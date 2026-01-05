import type { 
  StartAutomationPayload, 
  NavigationStep,
  Environment,
  NavigationRoute,
  ScrapedDevice,
  DeviceCatalog
} from '../types/navigation';

interface AutomationState {
  isRunning: boolean;
  currentTabId: number | null;
  currentRoute: NavigationRoute | null;
  currentEnvironment: Environment | null;
  currentStepIndex: number;
}

const state: AutomationState = {
  isRunning: false,
  currentTabId: null,
  currentRoute: null,
  currentEnvironment: null,
  currentStepIndex: 0
};

function buildUrl(environment: Environment, path: string): string {
  let url = environment.baseUrl;
  if (environment.pathPrefix) {
    url += environment.pathPrefix;
  }
  url += path;
  return url;
}

function notifyPopup(type: string, payload?: unknown) {
  chrome.runtime.sendMessage({ type, payload }).catch(() => {
    // Popup might be closed, ignore error
  });
}

async function executeStepInTab(tabId: number, step: NavigationStep): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, {
      type: 'EXECUTE_STEP',
      payload: { step }
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('Error executing step:', chrome.runtime.lastError);
        resolve(false);
      } else {
        resolve(response?.success || false);
      }
    });
  });
}

async function waitForPageLoad(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    const checkTab = () => {
      chrome.tabs.get(tabId, (tab) => {
        if (tab.status === 'complete') {
          // Give extra time for Vue to render
          setTimeout(resolve, 1000);
        } else {
          setTimeout(checkTab, 200);
        }
      });
    };
    checkTab();
  });
}

async function injectContentScript(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
  } catch (error) {
    console.log('Content script may already be injected:', error);
  }
}

async function runAutomation(payload: StartAutomationPayload) {
  const { environment, route } = payload;
  
  state.isRunning = true;
  state.currentRoute = route;
  state.currentEnvironment = environment;
  state.currentStepIndex = 0;
  
  try {
    // Create a new tab with the starting URL
    const firstStep = route.steps[0];
    let startUrl: string;
    
    if (firstStep.type === 'navigate' && firstStep.value) {
      startUrl = buildUrl(environment, firstStep.value);
      state.currentStepIndex = 1; // Skip the navigate step since we're opening directly
    } else {
      startUrl = buildUrl(environment, '/store/pub/application/type/');
    }
    
    const tab = await chrome.tabs.create({ url: startUrl });
    if (!tab.id) {
      throw new Error('Failed to create tab');
    }
    
    state.currentTabId = tab.id;
    
    // Wait for initial page load
    await waitForPageLoad(tab.id);
    await injectContentScript(tab.id);
    
    // Execute remaining steps
    for (let i = state.currentStepIndex; i < route.steps.length; i++) {
      const step = route.steps[i];
      state.currentStepIndex = i;
      
      notifyPopup('STEP_PROGRESS', {
        current: i + 1,
        total: route.steps.length,
        stepLabel: step.label
      });
      
      if (step.type === 'navigate') {
        // Navigate to URL
        const url = buildUrl(environment, step.value || '');
        await chrome.tabs.update(tab.id, { url });
        await waitForPageLoad(tab.id);
        await injectContentScript(tab.id);
      } else {
        // Execute step in content script
        const success = await executeStepInTab(tab.id, step);
        
        if (!success) {
          throw new Error(`Step failed: ${step.label}`);
        }
        
        // Wait for any navigation or DOM updates
        if (step.waitFor?.type === 'url') {
          await waitForUrlChange(tab.id, step.waitFor.value as string);
          await injectContentScript(tab.id);
        } else if (step.waitFor?.type === 'delay') {
          await new Promise(resolve => setTimeout(resolve, step.waitFor!.value as number));
        }
      }
    }
    
    notifyPopup('AUTOMATION_COMPLETE', { route: route.name });
    
  } catch (error) {
    console.error('Automation error:', error);
    notifyPopup('AUTOMATION_ERROR', { 
      error: error instanceof Error ? error.message : String(error) 
    });
  } finally {
    state.isRunning = false;
    state.currentTabId = null;
    state.currentRoute = null;
    state.currentStepIndex = 0;
  }
}

async function waitForUrlChange(tabId: number, urlPattern: string, timeoutMs: number = 30000): Promise<void> {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    
    const checkUrl = () => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) {
          reject(new Error('Tab closed'));
          return;
        }
        
        if (tab.url && tab.url.includes(urlPattern)) {
          // Wait for page to fully load
          if (tab.status === 'complete') {
            setTimeout(resolve, 500);
          } else {
            setTimeout(checkUrl, 200);
          }
        } else if (Date.now() - startTime > timeoutMs) {
          reject(new Error(`Timeout waiting for URL: ${urlPattern}`));
        } else {
          setTimeout(checkUrl, 200);
        }
      });
    };
    
    checkUrl();
  });
}

interface BatchAutomationPayload {
  environment: Environment;
  routes: NavigationRoute[];
}

async function runSingleTabAutomation(
  environment: Environment, 
  route: NavigationRoute, 
  tabId: number
): Promise<boolean> {
  try {
    // Wait for initial page load
    await waitForPageLoad(tabId);
    await injectContentScript(tabId);
    
    // Execute remaining steps (skip first navigate step)
    const firstStep = route.steps[0];
    const startIndex = (firstStep.type === 'navigate' && firstStep.value) ? 1 : 0;
    
    for (let j = startIndex; j < route.steps.length; j++) {
      const step = route.steps[j];
      
      if (step.type === 'navigate') {
        const url = buildUrl(environment, step.value || '');
        await chrome.tabs.update(tabId, { url });
        await waitForPageLoad(tabId);
        await injectContentScript(tabId);
      } else {
        const success = await executeStepInTab(tabId, step);
        
        if (!success) {
          console.error(`Step failed for ${route.name}: ${step.label}`);
          return false;
        }
        
        if (step.waitFor?.type === 'url') {
          try {
            await waitForUrlChange(tabId, step.waitFor.value as string);
            await injectContentScript(tabId);
          } catch (error) {
            console.error(`URL wait failed for ${route.name}:`, error);
            return false;
          }
        } else if (step.waitFor?.type === 'delay') {
          await new Promise(resolve => setTimeout(resolve, step.waitFor!.value as number));
        }
      }
    }
    
    return true;
  } catch (error) {
    console.error(`Automation error for ${route.name}:`, error);
    return false;
  }
}

async function runBatchAutomation(payload: BatchAutomationPayload) {
  const { environment, routes } = payload;
  
  state.isRunning = true;
  
  try {
    notifyPopup('TAB_PROGRESS', {
      current: 0,
      total: routes.length,
      routeName: 'Opening all tabs...'
    });
    
    // Step 1: Create all tabs simultaneously
    const tabPromises = routes.map(async (route) => {
      const firstStep = route.steps[0];
      let startUrl: string;
      
      if (firstStep.type === 'navigate' && firstStep.value) {
        startUrl = buildUrl(environment, firstStep.value);
      } else {
        startUrl = buildUrl(environment, '/store/pub/application/type/');
      }
      
      const tab = await chrome.tabs.create({ url: startUrl, active: false });
      return { route, tabId: tab.id };
    });
    
    const tabsWithRoutes = await Promise.all(tabPromises);
    
    notifyPopup('TAB_PROGRESS', {
      current: 0,
      total: routes.length,
      routeName: 'Running automation on all tabs...'
    });
    
    // Step 2: Run automation on all tabs in parallel
    const automationPromises = tabsWithRoutes.map(async ({ route, tabId }, index) => {
      if (!tabId) {
        console.error('Failed to create tab for route:', route.name);
        return { route, success: false };
      }
      
      const success = await runSingleTabAutomation(environment, route, tabId);
      
      // Notify progress as each tab completes
      notifyPopup('TAB_PROGRESS', {
        current: index + 1,
        total: routes.length,
        routeName: `${route.name} - ${success ? 'Done' : 'Failed'}`
      });
      
      return { route, success };
    });
    
    const results = await Promise.all(automationPromises);
    const completedCount = results.filter(r => r.success).length;
    
    notifyPopup('BATCH_COMPLETE', { completed: completedCount, total: routes.length });
    
  } catch (error) {
    console.error('Batch automation error:', error);
    notifyPopup('AUTOMATION_ERROR', { 
      error: error instanceof Error ? error.message : String(error) 
    });
  } finally {
    state.isRunning = false;
    state.currentTabId = null;
    state.currentRoute = null;
    state.currentStepIndex = 0;
  }
}

interface RefreshPayload {
  environment: Environment;
  deviceType: 'iphone' | 'android' | 'all';
}

// Navigation steps to reach device list page
function getNavigationStepsForRefresh(deviceType: 'iphone' | 'android'): NavigationStep[] {
  const deviceSelector = deviceType === 'iphone' ? 'iPhone' : 'Android';
  
  return [
    {
      type: 'navigate',
      label: 'Go to application type page',
      value: '/store/pub/application/type/'
    },
    {
      type: 'click',
      label: 'Select "新しい電話番号を発行する"',
      target: {
        strategies: [
          { kind: 'text', selector: '新しい電話番号を発行する' }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'delay', value: 1000 }
    },
    {
      type: 'click',
      label: 'Select "買う"',
      target: {
        strategies: [
          { kind: 'text', selector: '買う' }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'delay', value: 1000 }
    },
    {
      type: 'click',
      label: 'Click "次へ" button',
      target: {
        strategies: [
          { kind: 'text', selector: '次へ' }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: 'sim-check' }
    },
    {
      type: 'click',
      label: 'Click "準備OK" button',
      target: {
        strategies: [
          { kind: 'text', selector: '準備OK' }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: 'term-type-select' }
    },
    {
      type: 'click',
      label: `Select "${deviceSelector}"`,
      target: {
        strategies: [
          { kind: 'text', selector: deviceSelector }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: deviceType === 'iphone' ? 'iphone=1' : 'android=1' }
    }
  ];
}

async function scrapeDevicesFromPage(
  environment: Environment, 
  deviceType: 'iphone' | 'android',
  stepOffset: number,
  totalSteps: number
): Promise<ScrapedDevice[]> {
  const deviceLabel = deviceType === 'iphone' ? 'iPhone' : 'Android';
  const steps = getNavigationStepsForRefresh(deviceType);
  const totalNavigationSteps = steps.length;
  
  // Start at the type page
  const startUrl = buildUrl(environment, '/store/pub/application/type/');
  
  notifyPopup('REFRESH_PROGRESS', { 
    step: stepOffset, 
    totalSteps, 
    status: `Step 1/${totalNavigationSteps + 1}: Opening application type page...`,
    deviceType 
  });
  
  const tab = await chrome.tabs.create({ url: startUrl, active: false });
  if (!tab.id) {
    throw new Error('Failed to create tab for scraping');
  }
  
  try {
    await waitForPageLoad(tab.id);
    await injectContentScript(tab.id);
    
    // Execute each navigation step
    for (let i = 1; i < steps.length; i++) {
      const step = steps[i];
      const stepNum = i + 1;
      
      notifyPopup('REFRESH_PROGRESS', { 
        step: stepOffset, 
        totalSteps, 
        status: `Step ${stepNum}/${totalNavigationSteps + 1}: ${step.label}`,
        deviceType 
      });
      
      if (step.type === 'navigate') {
        const url = buildUrl(environment, step.value || '');
        await chrome.tabs.update(tab.id, { url });
        await waitForPageLoad(tab.id);
        await injectContentScript(tab.id);
      } else {
        const success = await executeStepInTab(tab.id, step);
        
        if (!success) {
          console.error(`Step failed: ${step.label}`);
          // Continue anyway, the page might have changed
        }
        
        if (step.waitFor?.type === 'url') {
          try {
            await waitForUrlChange(tab.id, step.waitFor.value as string);
            await injectContentScript(tab.id);
          } catch (error) {
            console.error(`URL wait failed: ${error}`);
          }
        } else if (step.waitFor?.type === 'delay') {
          await new Promise(resolve => setTimeout(resolve, step.waitFor!.value as number));
        }
      }
    }
    
    // Wait for device list page to fully load
    await waitForPageLoad(tab.id);
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    notifyPopup('REFRESH_PROGRESS', { 
      step: stepOffset, 
      totalSteps, 
      status: `Step ${totalNavigationSteps + 1}/${totalNavigationSteps + 1}: Scraping ${deviceLabel} device list...`,
      deviceType 
    });
    
    await injectContentScript(tab.id);
    
    const response = await new Promise<{ success: boolean; devices: ScrapedDevice[] }>((resolve) => {
      chrome.tabs.sendMessage(tab.id!, {
        type: 'SCRAPE_DEVICES',
        payload: { deviceType }
      }, (result) => {
        if (chrome.runtime.lastError) {
          console.error('Scrape error:', chrome.runtime.lastError);
          resolve({ success: false, devices: [] });
        } else {
          resolve(result || { success: false, devices: [] });
        }
      });
    });
    
    notifyPopup('REFRESH_PROGRESS', { 
      step: stepOffset, 
      totalSteps, 
      status: `Found ${response.devices?.length || 0} ${deviceLabel} devices`,
      deviceType 
    });
    
    return response.devices || [];
  } finally {
    await chrome.tabs.remove(tab.id);
  }
}

async function refreshDeviceCatalog(payload: RefreshPayload) {
  const { environment, deviceType } = payload;
  
  state.isRunning = true;
  
  try {
    // Calculate total steps based on device type
    const totalSteps = deviceType === 'all' ? 3 : 2; // 1 for each device type + 1 for saving
    let currentStep = 1;
    
    notifyPopup('REFRESH_PROGRESS', { 
      step: currentStep, 
      totalSteps, 
      status: 'Starting refresh...',
      deviceType 
    });
    
    let iphoneDevices: ScrapedDevice[] = [];
    let androidDevices: ScrapedDevice[] = [];
    
    if (deviceType === 'iphone' || deviceType === 'all') {
      iphoneDevices = await scrapeDevicesFromPage(environment, 'iphone', currentStep, totalSteps);
      currentStep++;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    if (deviceType === 'android' || deviceType === 'all') {
      androidDevices = await scrapeDevicesFromPage(environment, 'android', currentStep, totalSteps);
      currentStep++;
    }
    
    notifyPopup('REFRESH_PROGRESS', { 
      step: currentStep, 
      totalSteps, 
      status: 'Saving to storage...',
      deviceType 
    });
    
    const existingCatalog = await chrome.storage.local.get('deviceCatalog');
    const storedCatalog = existingCatalog.deviceCatalog as DeviceCatalog | undefined;
    const catalog: DeviceCatalog = storedCatalog || { iphone: [], android: [], lastUpdated: '' };
    
    if (deviceType === 'iphone' || deviceType === 'all') {
      catalog.iphone = iphoneDevices;
    }
    if (deviceType === 'android' || deviceType === 'all') {
      catalog.android = androidDevices;
    }
    catalog.lastUpdated = new Date().toISOString();
    
    await chrome.storage.local.set({ deviceCatalog: catalog });
    
    notifyPopup('REFRESH_COMPLETE', { 
      catalog,
      iphoneCount: catalog.iphone.length,
      androidCount: catalog.android.length
    });
    
  } catch (error) {
    console.error('Refresh error:', error);
    notifyPopup('REFRESH_ERROR', { 
      error: error instanceof Error ? error.message : String(error) 
    });
  } finally {
    state.isRunning = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_AUTOMATION') {
    if (state.isRunning) {
      sendResponse({ error: 'Automation already running' });
      return true;
    }
    
    runAutomation(message.payload as StartAutomationPayload);
    sendResponse({ success: true });
    return true;
  }
  
  if (message.type === 'START_BATCH_AUTOMATION') {
    if (state.isRunning) {
      sendResponse({ error: 'Automation already running' });
      return true;
    }
    
    runBatchAutomation(message.payload as BatchAutomationPayload);
    sendResponse({ success: true });
    return true;
  }
  
  if (message.type === 'REFRESH_DEVICES') {
    if (state.isRunning) {
      sendResponse({ error: 'Operation already running' });
      return true;
    }
    
    refreshDeviceCatalog(message.payload as RefreshPayload);
    sendResponse({ success: true });
    return true;
  }
  
  if (message.type === 'GET_DEVICE_CATALOG') {
    chrome.storage.local.get('deviceCatalog').then(result => {
      sendResponse({ catalog: result.deviceCatalog || null });
    });
    return true;
  }
  
  if (message.type === 'STEP_COMPLETE') {
    // Handle step completion from content script
    return true;
  }
  
  return false;
});

// Listen for tab updates to handle navigation
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (state.isRunning && tabId === state.currentTabId && changeInfo.status === 'complete') {
    // Re-inject content script after navigation
    injectContentScript(tabId);
  }
});

console.log('Ahamo Navigation Extension background script loaded');
