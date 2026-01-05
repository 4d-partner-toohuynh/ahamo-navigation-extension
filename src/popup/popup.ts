import type { 
  NavigationConfig, 
  NavigationCategory, 
  NavigationRoute, 
  Environment,
  StartAutomationPayload,
  DeviceCatalog,
  ScrapedDevice
} from '../types/navigation';

let config: NavigationConfig | null = null;
let selectedEnvironment: Environment | null = null;
let isRunning = false;
let selectedRoutes: Set<string> = new Set();
let lastClickedIndex: number = -1;
let allRouteIds: string[] = [];
let deviceCatalog: DeviceCatalog | null = null;

async function loadConfig(): Promise<NavigationConfig> {
  const response = await fetch(chrome.runtime.getURL('config/navigation.json'));
  return response.json();
}

function getEnvironmentById(id: string): Environment | undefined {
  return config?.environments.find(env => env.id === id);
}

function getRouteById(id: string): NavigationRoute | undefined {
  if (!config) return undefined;
  for (const category of config.categories) {
    const route = category.routes.find(r => r.id === id);
    if (route) return route;
  }
  return undefined;
}

function updateStatus(text: string, type: 'normal' | 'running' | 'success' | 'error' = 'normal') {
  const statusText = document.getElementById('statusText');
  if (statusText) {
    statusText.textContent = text;
    statusText.className = `status-text ${type}`;
  }
}

function updateProgress(current: number, total: number) {
  const progressBar = document.getElementById('progressBar');
  const progressFill = document.getElementById('progressFill');
  
  if (progressBar && progressFill) {
    if (total > 0) {
      progressBar.style.display = 'block';
      const percentage = (current / total) * 100;
      progressFill.style.width = `${percentage}%`;
    } else {
      progressBar.style.display = 'none';
    }
  }
}

function updateCurrentStep(text: string) {
  const currentStep = document.getElementById('currentStep');
  if (currentStep) {
    currentStep.textContent = text;
  }
}

function updateSelectedCount() {
  const countEl = document.getElementById('selectedCount');
  const openBtn = document.getElementById('openSelectedBtn') as HTMLButtonElement;
  
  if (countEl) {
    countEl.textContent = String(selectedRoutes.size);
  }
  
  if (openBtn) {
    openBtn.disabled = selectedRoutes.size === 0 || isRunning;
  }
}

function updateCheckboxState(routeId: string, checked: boolean) {
  const checkbox = document.querySelector(`input[data-route-id="${routeId}"]`) as HTMLInputElement;
  const routeItem = checkbox?.closest('.route-item');
  
  if (checkbox) {
    checkbox.checked = checked;
  }
  
  if (routeItem) {
    if (checked) {
      routeItem.classList.add('selected');
    } else {
      routeItem.classList.remove('selected');
    }
  }
}

function toggleRoute(routeId: string, checked: boolean) {
  if (checked) {
    selectedRoutes.add(routeId);
  } else {
    selectedRoutes.delete(routeId);
  }
  updateCheckboxState(routeId, checked);
  updateSelectedCount();
  updateCategoryCheckboxes();
}

function handleRouteClick(routeId: string, event: MouseEvent) {
  if (isRunning) return;
  
  const currentIndex = allRouteIds.indexOf(routeId);
  const isChecked = selectedRoutes.has(routeId);
  
  if (event.shiftKey && lastClickedIndex !== -1) {
    const start = Math.min(lastClickedIndex, currentIndex);
    const end = Math.max(lastClickedIndex, currentIndex);
    const newState = !isChecked;
    
    for (let i = start; i <= end; i++) {
      toggleRoute(allRouteIds[i], newState);
    }
  } else {
    toggleRoute(routeId, !isChecked);
  }
  
  lastClickedIndex = currentIndex;
}

function updateCategoryCheckboxes() {
  if (!config) return;
  
  config.categories.forEach(category => {
    const categoryCheckbox = document.querySelector(`input[data-category-id="${category.id}"]`) as HTMLInputElement;
    if (!categoryCheckbox) return;
    
    const categoryRouteIds = category.routes.map(r => r.id);
    const selectedInCategory = categoryRouteIds.filter(id => selectedRoutes.has(id)).length;
    
    if (selectedInCategory === 0) {
      categoryCheckbox.checked = false;
      categoryCheckbox.indeterminate = false;
    } else if (selectedInCategory === categoryRouteIds.length) {
      categoryCheckbox.checked = true;
      categoryCheckbox.indeterminate = false;
    } else {
      categoryCheckbox.checked = false;
      categoryCheckbox.indeterminate = true;
    }
  });
}

function toggleCategory(categoryId: string, checked: boolean) {
  if (!config || isRunning) return;
  
  const category = config.categories.find(c => c.id === categoryId);
  if (!category) return;
  
  category.routes.forEach(route => {
    toggleRoute(route.id, checked);
  });
}

function selectAll() {
  if (isRunning) return;
  allRouteIds.forEach(id => toggleRoute(id, true));
}

function clearAll() {
  if (isRunning) return;
  allRouteIds.forEach(id => toggleRoute(id, false));
  lastClickedIndex = -1;
}

function setButtonsDisabled(disabled: boolean) {
  const checkboxes = document.querySelectorAll('.route-checkbox, .category-checkbox');
  checkboxes.forEach(checkbox => {
    (checkbox as HTMLInputElement).disabled = disabled;
  });
  
  const actionBtns = document.querySelectorAll('.action-btn');
  actionBtns.forEach(btn => {
    (btn as HTMLButtonElement).disabled = disabled;
  });
  
  const routeItems = document.querySelectorAll('.route-item');
  routeItems.forEach(item => {
    if (disabled) {
      item.classList.add('disabled');
    } else {
      item.classList.remove('disabled');
    }
  });
  
  isRunning = disabled;
  updateSelectedCount();
}

function renderNavigationTree(categories: NavigationCategory[]) {
  const container = document.getElementById('navigationTree');
  if (!container) return;
  
  container.innerHTML = '';
  allRouteIds = [];
  
  categories.forEach(category => {
    const categoryEl = document.createElement('div');
    categoryEl.className = 'category';
    
    const headerEl = document.createElement('div');
    headerEl.className = 'category-header';
    headerEl.innerHTML = `
      <span>${category.name}</span>
      <span class="arrow">▼</span>
    `;
    
    const selectAllEl = document.createElement('div');
    selectAllEl.className = 'category-select-all';
    selectAllEl.innerHTML = `
      <input type="checkbox" class="category-checkbox" data-category-id="${category.id}">
      <label>Select all ${category.routes.length} devices</label>
    `;
    
    const categoryCheckbox = selectAllEl.querySelector('input') as HTMLInputElement;
    categoryCheckbox.addEventListener('change', (e) => {
      e.stopPropagation();
      toggleCategory(category.id, categoryCheckbox.checked);
    });
    
    selectAllEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).tagName !== 'INPUT') {
        e.stopPropagation();
        categoryCheckbox.checked = !categoryCheckbox.checked;
        toggleCategory(category.id, categoryCheckbox.checked);
      }
    });
    
    const routesEl = document.createElement('div');
    routesEl.className = 'category-routes';
    
    category.routes.forEach(route => {
      allRouteIds.push(route.id);
      
      const routeEl = document.createElement('div');
      routeEl.className = 'route-item';
      routeEl.innerHTML = `
        <input type="checkbox" class="route-checkbox" data-route-id="${route.id}">
        <div class="route-content">
          <div class="route-name">${route.name}</div>
          <div class="route-description">${route.description}</div>
          <div class="route-target">${route.targetUrl}</div>
        </div>
      `;
      
      const checkbox = routeEl.querySelector('input') as HTMLInputElement;
      
      checkbox.addEventListener('click', (e) => {
        e.stopPropagation();
        handleRouteClick(route.id, e as MouseEvent);
      });
      
      routeEl.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          handleRouteClick(route.id, e as MouseEvent);
        }
      });
      
      routesEl.appendChild(routeEl);
    });
    
    headerEl.addEventListener('click', () => {
      headerEl.classList.toggle('collapsed');
      routesEl.classList.toggle('collapsed');
      selectAllEl.classList.toggle('collapsed');
    });
    
    categoryEl.appendChild(headerEl);
    categoryEl.appendChild(selectAllEl);
    categoryEl.appendChild(routesEl);
    container.appendChild(categoryEl);
  });
}

function setupEnvironmentTabs() {
  const tabs = document.querySelectorAll('.env-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      if (isRunning) return;
      
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      
      const envId = (tab as HTMLElement).dataset.env;
      if (envId) {
        selectedEnvironment = getEnvironmentById(envId) || null;
        updateStatus(`Environment: ${selectedEnvironment?.name || 'Unknown'}`);
      }
    });
  });
}

function setupActionButtons() {
  const selectAllBtn = document.getElementById('selectAllBtn');
  const clearBtn = document.getElementById('clearBtn');
  const openSelectedBtn = document.getElementById('openSelectedBtn');
  
  selectAllBtn?.addEventListener('click', selectAll);
  clearBtn?.addEventListener('click', clearAll);
  openSelectedBtn?.addEventListener('click', openSelectedTabs);
}

function setupRefreshButtons() {
  const refreshIphoneBtn = document.getElementById('refreshIphoneBtn');
  const refreshAndroidBtn = document.getElementById('refreshAndroidBtn');
  const refreshAllBtn = document.getElementById('refreshAllBtn');
  
  refreshIphoneBtn?.addEventListener('click', () => refreshDevices('iphone'));
  refreshAndroidBtn?.addEventListener('click', () => refreshDevices('android'));
  refreshAllBtn?.addEventListener('click', () => refreshDevices('all'));
}

function setRefreshButtonsDisabled(disabled: boolean) {
  const refreshBtns = document.querySelectorAll('.refresh-btn');
  refreshBtns.forEach(btn => {
    (btn as HTMLButtonElement).disabled = disabled;
  });
}

async function refreshDevices(deviceType: 'iphone' | 'android' | 'all') {
  if (!selectedEnvironment || isRunning) return;
  
  setRefreshButtonsDisabled(true);
  setButtonsDisabled(true);
  updateStatus(`Refreshing ${deviceType} devices...`, 'running');
  
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'REFRESH_DEVICES',
      payload: {
        environment: selectedEnvironment,
        deviceType
      }
    });
    
    if (response?.error) {
      updateStatus(`Error: ${response.error}`, 'error');
      setRefreshButtonsDisabled(false);
      setButtonsDisabled(false);
    }
  } catch (error) {
    updateStatus(`Error: ${error}`, 'error');
    setRefreshButtonsDisabled(false);
    setButtonsDisabled(false);
  }
}

function updateLastUpdated() {
  const lastUpdatedEl = document.getElementById('lastUpdated');
  if (lastUpdatedEl && deviceCatalog?.lastUpdated) {
    const date = new Date(deviceCatalog.lastUpdated);
    lastUpdatedEl.textContent = `Last updated: ${date.toLocaleString('ja-JP')}`;
  } else if (lastUpdatedEl) {
    lastUpdatedEl.textContent = 'Last updated: Never (using bundled list)';
  }
}

function generateRouteFromDevice(device: ScrapedDevice, baseSteps: NavigationRoute['steps']): NavigationRoute {
  const deviceId = device.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const isIphone = device.type === 'iphone';
  
  const steps: NavigationRoute['steps'] = [
    ...baseSteps.slice(0, -1),
    {
      type: 'click',
      label: `Select ${device.name}`,
      target: {
        strategies: [
          {
            kind: 'text',
            selector: device.name
          }
        ],
        preferredIndex: 0
      },
      waitFor: {
        type: 'url',
        value: '/contract/'
      }
    }
  ];
  
  return {
    id: `dynamic-${deviceId}`,
    name: device.name,
    description: device.price ? `Navigate to ${device.name} (${device.price})` : `Navigate to ${device.name}`,
    targetUrl: '/store/pub/application/contract/',
    steps
  };
}

function getBaseStepsForDeviceType(deviceType: 'iphone' | 'android'): NavigationRoute['steps'] {
  return [
    {
      type: 'navigate',
      label: 'Go to application type page',
      value: '/store/pub/application/type/'
    },
    {
      type: 'click',
      label: "Select 'Issue new phone number'",
      target: {
        strategies: [{ kind: 'text', selector: '新しい電話番号を発行する' }],
        preferredIndex: 0
      },
      waitFor: { type: 'selector', value: '買う' }
    },
    {
      type: 'click',
      label: "Select 'Buy device'",
      target: {
        strategies: [{ kind: 'text', selector: '買う' }],
        preferredIndex: 0
      },
      waitFor: { type: 'selector', value: '次へ' }
    },
    {
      type: 'click',
      label: 'Click Next button',
      target: {
        strategies: [
          { kind: 'css', selector: "button[type='submit']" },
          { kind: 'text', selector: '次へ' }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: '/terminal/sim-check/' }
    },
    {
      type: 'click',
      label: 'Click Ready button',
      target: {
        strategies: [
          { kind: 'text', selector: '準備OK' },
          { kind: 'css', selector: "button[type='submit']" }
        ],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: '/term-type-select.html' }
    },
    {
      type: 'click',
      label: deviceType === 'iphone' ? 'Select iPhone' : 'Select Android',
      target: {
        strategies: [{ kind: 'text', selector: deviceType === 'iphone' ? 'iPhone' : 'Android' }],
        preferredIndex: 0
      },
      waitFor: { type: 'url', value: deviceType === 'iphone' ? 'iphone=1' : 'android=1' }
    }
  ];
}

function mergeCategoriesWithCatalog(staticCategories: NavigationCategory[]): NavigationCategory[] {
  if (!deviceCatalog || (deviceCatalog.iphone.length === 0 && deviceCatalog.android.length === 0)) {
    return staticCategories;
  }
  
  const categories: NavigationCategory[] = [];
  
  if (deviceCatalog.iphone.length > 0) {
    const iphoneBaseSteps = getBaseStepsForDeviceType('iphone');
    categories.push({
      id: 'dynamic-iphone',
      name: `iPhone Devices (${deviceCatalog.iphone.length} - Refreshed)`,
      routes: deviceCatalog.iphone.map(device => generateRouteFromDevice(device, iphoneBaseSteps))
    });
  } else {
    const staticIphone = staticCategories.find(c => c.id === 'iphone-devices');
    if (staticIphone) categories.push(staticIphone);
  }
  
  if (deviceCatalog.android.length > 0) {
    const androidBaseSteps = getBaseStepsForDeviceType('android');
    const androidRoutes = deviceCatalog.android.map(device => generateRouteFromDevice(device, androidBaseSteps));
    categories.push({
      id: 'dynamic-android',
      name: `Android Devices (${deviceCatalog.android.length} - Refreshed)`,
      routes: androidRoutes
    });
  } else {
    const staticAndroid = staticCategories.filter(c => c.id.includes('android') || c.id.includes('pixel') || c.id.includes('galaxy') || c.id.includes('aquos') || c.id.includes('xperia') || c.id.includes('arrows') || c.id.includes('motorola'));
    categories.push(...staticAndroid);
  }
  
  return categories;
}

async function openSelectedTabs() {
  if (!selectedEnvironment || selectedRoutes.size === 0 || isRunning) return;
  
  const routeIds = Array.from(selectedRoutes);
  const routes = routeIds.map(id => getRouteById(id)).filter(Boolean) as NavigationRoute[];
  
  if (routes.length === 0) return;
  
  setButtonsDisabled(true);
  updateStatus(`Opening ${routes.length} tabs...`, 'running');
  updateProgress(0, routes.length);
  
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'START_BATCH_AUTOMATION',
      payload: {
        environment: selectedEnvironment,
        routes: routes
      }
    });
    
    if (response?.error) {
      updateStatus(`Error: ${response.error}`, 'error');
      setButtonsDisabled(false);
      updateProgress(0, 0);
    }
  } catch (error) {
    updateStatus(`Error: ${error}`, 'error');
    setButtonsDisabled(false);
    updateProgress(0, 0);
  }
}

async function startNavigation(route: NavigationRoute) {
  if (!selectedEnvironment || isRunning) return;
  
  setButtonsDisabled(true);
  updateStatus(`Starting: ${route.name}`, 'running');
  updateProgress(0, route.steps.length);
  updateCurrentStep('Initializing...');
  
  const payload: StartAutomationPayload = {
    environment: selectedEnvironment,
    route: route
  };
  
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'START_AUTOMATION',
      payload
    });
    
    if (response?.error) {
      updateStatus(`Error: ${response.error}`, 'error');
      setButtonsDisabled(false);
      updateProgress(0, 0);
    }
  } catch (error) {
    updateStatus(`Error: ${error}`, 'error');
    setButtonsDisabled(false);
    updateProgress(0, 0);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case 'STEP_PROGRESS':
      updateProgress(message.payload.current, message.payload.total);
      updateCurrentStep(message.payload.stepLabel);
      break;
      
    case 'TAB_PROGRESS':
      updateProgress(message.payload.current, message.payload.total);
      updateCurrentStep(`Tab ${message.payload.current}/${message.payload.total}: ${message.payload.routeName}`);
      break;
      
    case 'AUTOMATION_COMPLETE':
      updateStatus('Navigation complete!', 'success');
      setButtonsDisabled(false);
      updateProgress(0, 0);
      updateCurrentStep('');
      break;
      
    case 'BATCH_COMPLETE':
      updateStatus(`Opened ${message.payload.completed} tabs successfully!`, 'success');
      setButtonsDisabled(false);
      updateProgress(0, 0);
      updateCurrentStep('');
      break;
      
    case 'AUTOMATION_ERROR':
      updateStatus(`Error: ${message.payload.error}`, 'error');
      setButtonsDisabled(false);
      updateProgress(0, 0);
      updateCurrentStep('');
      break;
      
    case 'REFRESH_PROGRESS':
      if (message.payload.step && message.payload.totalSteps) {
        updateStatus(`Step ${message.payload.step}/${message.payload.totalSteps}: ${message.payload.status}`, 'running');
        updateProgress(message.payload.step, message.payload.totalSteps);
      } else {
        updateStatus(message.payload.status, 'running');
      }
      updateCurrentStep(message.payload.status);
      break;
      
    case 'REFRESH_COMPLETE':
      deviceCatalog = message.payload.catalog;
      updateLastUpdated();
      updateStatus(`Refresh complete! iPhone: ${message.payload.iphoneCount}, Android: ${message.payload.androidCount}`, 'success');
      setRefreshButtonsDisabled(false);
      setButtonsDisabled(false);
      updateCurrentStep('');
      if (config) {
        selectedRoutes.clear();
        const categories = mergeCategoriesWithCatalog(config.categories);
        renderNavigationTree(categories);
        updateSelectedCount();
      }
      break;
      
    case 'REFRESH_ERROR':
      updateStatus(`Refresh error: ${message.payload.error}`, 'error');
      setRefreshButtonsDisabled(false);
      setButtonsDisabled(false);
      updateCurrentStep('');
      break;
  }
});

async function loadDeviceCatalog(): Promise<DeviceCatalog | null> {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_DEVICE_CATALOG' });
    return response?.catalog || null;
  } catch {
    return null;
  }
}

async function init() {
  try {
    config = await loadConfig();
    selectedEnvironment = config.environments[0];
    
    deviceCatalog = await loadDeviceCatalog();
    
    setupEnvironmentTabs();
    setupActionButtons();
    setupRefreshButtons();
    
    const categories = mergeCategoriesWithCatalog(config.categories);
    renderNavigationTree(categories);
    
    updateStatus(`Environment: ${selectedEnvironment.name}`);
    updateSelectedCount();
    updateLastUpdated();
  } catch (error) {
    updateStatus(`Failed to load config: ${error}`, 'error');
  }
}

document.addEventListener('DOMContentLoaded', init);
