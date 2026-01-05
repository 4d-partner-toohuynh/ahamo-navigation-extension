import type { NavigationStep, TargetSelector, SelectorStrategy, ScrapedDevice } from '../types/navigation';

function findElementByText(text: string, scopeSelector?: string): Element | null {
  const scope = scopeSelector ? document.querySelector(scopeSelector) : document;
  if (!scope) return null;
  
  // Try to find element containing the exact text
  const walker = document.createTreeWalker(
    scope,
    NodeFilter.SHOW_TEXT,
    null
  );
  
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    if (node.textContent?.trim() === text || node.textContent?.includes(text)) {
      // Return the closest clickable parent
      let parent = node.parentElement;
      while (parent) {
        if (
          parent.tagName === 'BUTTON' ||
          parent.tagName === 'A' ||
          parent.tagName === 'INPUT' ||
          parent.tagName === 'LABEL' ||
          parent.hasAttribute('role') ||
          parent.onclick ||
          getComputedStyle(parent).cursor === 'pointer'
        ) {
          return parent;
        }
        // Check if parent is a div that looks clickable (common in Vue apps)
        if (parent.tagName === 'DIV' && parent.closest('label')) {
          return parent.closest('label');
        }
        parent = parent.parentElement;
      }
      // If no clickable parent found, return the text node's parent
      return node.parentElement;
    }
  }
  
  return null;
}

function findElementByStrategy(strategy: SelectorStrategy): Element | null {
  switch (strategy.kind) {
    case 'css':
      return document.querySelector(strategy.selector);
      
    case 'text':
      return findElementByText(strategy.selector, strategy.scopeCss);
      
    case 'role':
      return document.querySelector(`[role="${strategy.selector}"]`);
      
    case 'xpath':
      const result = document.evaluate(
        strategy.selector,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return result.singleNodeValue as Element | null;
      
    default:
      return null;
  }
}

function findElement(target: TargetSelector): Element | null {
  // Try preferred strategy first
  const preferredStrategy = target.strategies[target.preferredIndex];
  if (preferredStrategy) {
    const element = findElementByStrategy(preferredStrategy);
    if (element) return element;
  }
  
  // Try all strategies as fallback
  for (let i = 0; i < target.strategies.length; i++) {
    if (i === target.preferredIndex) continue;
    const element = findElementByStrategy(target.strategies[i]);
    if (element) return element;
  }
  
  return null;
}

function isElementVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    style.visibility !== 'hidden' &&
    style.display !== 'none' &&
    style.opacity !== '0'
  );
}

function scrollIntoViewIfNeeded(element: Element): void {
  const rect = element.getBoundingClientRect();
  const isInViewport = (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= window.innerHeight &&
    rect.right <= window.innerWidth
  );
  
  if (!isInViewport) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

async function waitForSelector(selector: string, timeoutMs: number = 10000): Promise<Element | null> {
  return new Promise((resolve) => {
    const startTime = Date.now();
    
    const check = () => {
      // Try CSS selector first
      let element = document.querySelector(selector);
      
      // If not found, try text search
      if (!element) {
        element = findElementByText(selector);
      }
      
      if (element && isElementVisible(element)) {
        resolve(element);
        return;
      }
      
      if (Date.now() - startTime > timeoutMs) {
        resolve(null);
        return;
      }
      
      // Use MutationObserver for efficiency
      setTimeout(check, 200);
    };
    
    check();
  });
}

async function clickElement(element: Element): Promise<void> {
  scrollIntoViewIfNeeded(element);
  
  // Wait a bit for scroll to complete
  await new Promise(resolve => setTimeout(resolve, 100));
  
  // Try multiple click methods for Vue compatibility
  if (element instanceof HTMLElement) {
    // Method 1: Direct click
    element.click();
    
    // Method 2: Dispatch events (for Vue)
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    const mouseUp = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    
    element.dispatchEvent(mouseDown);
    element.dispatchEvent(mouseUp);
    element.dispatchEvent(click);
  }
}

async function executeStep(step: NavigationStep): Promise<boolean> {
  const timeoutMs = step.timeoutMs || 10000;
  
  try {
    switch (step.type) {
      case 'click':
        if (!step.target) {
          console.error('Click step missing target');
          return false;
        }
        
        // Wait for element to appear
        let element: Element | null = null;
        const startTime = Date.now();
        
        while (!element && Date.now() - startTime < timeoutMs) {
          element = findElement(step.target);
          if (!element || !isElementVisible(element)) {
            element = null;
            await new Promise(resolve => setTimeout(resolve, 200));
          }
        }
        
        if (!element) {
          console.error('Element not found for step:', step.label);
          return false;
        }
        
        await clickElement(element);
        
        // Wait for the expected condition after click
        if (step.waitFor) {
          if (step.waitFor.type === 'selector') {
            const waitElement = await waitForSelector(step.waitFor.value as string, timeoutMs);
            if (!waitElement) {
              console.warn('Wait condition not met, but continuing:', step.waitFor.value);
            }
          } else if (step.waitFor.type === 'delay') {
            await new Promise(resolve => setTimeout(resolve, step.waitFor!.value as number));
          }
          // URL wait is handled by background script
        }
        
        return true;
        
      case 'wait': {
        const waitCondition = step.waitFor;
        if (waitCondition) {
          if (waitCondition.type === 'selector') {
            const waitElement = await waitForSelector(waitCondition.value as string, timeoutMs);
            return waitElement !== null;
          } else if (waitCondition.type === 'delay') {
            await new Promise(resolve => setTimeout(resolve, waitCondition.value as number));
            return true;
          }
        }
        return true;
      }
        
      case 'assertUrl':
        return window.location.href.includes(step.value || '');
        
      default:
        console.warn('Unknown step type:', step.type);
        return true;
    }
  } catch (error) {
    console.error('Error executing step:', error);
    return false;
  }
}

// Normalize device name for deduplication
function normalizeDeviceName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')  // Collapse multiple spaces
    .replace(/　/g, ' ')   // Full-width space to half-width
    .replace(/[（）]/g, (c) => c === '（' ? '(' : ')')  // Full-width parentheses
    .replace(/\d+GB/gi, '')  // Remove storage variants
    .replace(/\(予約受付中\)/g, '')  // Remove reservation text
    .replace(/\(在庫なし\)/g, '')  // Remove out of stock text
    .replace(/\s+/g, ' ')  // Collapse spaces again after removals
    .trim();
}

// Check if name matches device pattern
function matchesDevicePattern(name: string, deviceType: 'iphone' | 'android'): boolean {
  const pattern = deviceType === 'iphone'
    ? /iPhone\s*(\d+|Pro|Air|SE|Plus|Max)/i
    : /(Galaxy|Pixel|AQUOS|Xperia|arrows|motorola|razr)/i;
  return pattern.test(name);
}

function scrapeDeviceList(deviceType: 'iphone' | 'android'): ScrapedDevice[] {
  // Use Map for deduplication by normalized name
  const deviceMap = new Map<string, ScrapedDevice>();
  
  // Helper to add device with deduplication
  const addDevice = (name: string, price?: string) => {
    const normalizedName = normalizeDeviceName(name);
    // Skip if already exists or doesn't match device pattern
    if (deviceMap.has(normalizedName)) return;
    if (!matchesDevicePattern(name, deviceType)) return;
    if (name.length > 50 || name.length < 3) return;
    
    deviceMap.set(normalizedName, {
      name: name.trim(),
      type: deviceType,
      price: price?.trim()
    });
  };
  
  // Strategy 1: Look for clickable device links (most reliable)
  const clickableElements = document.querySelectorAll('a[href*="terminal"], a[href*="contract"], button');
  clickableElements.forEach(el => {
    // Look for device name in headings within the clickable element
    const headings = el.querySelectorAll('h1, h2, h3, h4, h5, h6, strong, b, [class*="name"], [class*="title"]');
    headings.forEach(heading => {
      const name = heading.textContent?.trim();
      if (name) {
        const priceEl = el.querySelector('[class*="price"]');
        addDevice(name, priceEl?.textContent || undefined);
      }
    });
    
    // Also check the element's direct text if no headings found
    if (headings.length === 0) {
      const text = el.textContent?.trim();
      if (text && text.length < 50) {
        const firstLine = text.split('\n')[0].trim();
        addDevice(firstLine);
      }
    }
  });
  
  // Strategy 2: Look for product cards/items with device names
  if (deviceMap.size === 0) {
    const productSelectors = [
      '.product-card',
      '.product-item',
      '.device-item',
      '.terminal-item'
    ];
    
    for (const selector of productSelectors) {
      const items = document.querySelectorAll(selector);
      items.forEach(item => {
        const nameEl = item.querySelector('h2, h3, h4, .name, .title');
        const priceEl = item.querySelector('.price, [class*="price"]');
        
        if (nameEl) {
          const name = nameEl.textContent?.trim();
          if (name) {
            addDevice(name, priceEl?.textContent || undefined);
          }
        }
      });
      
      if (deviceMap.size > 0) break;
    }
  }
  
  // Strategy 3: Look for any element containing device names
  if (deviceMap.size === 0) {
    const allElements = document.querySelectorAll('h1, h2, h3, h4, h5, h6, a, button, strong, b');
    allElements.forEach(el => {
      const text = el.textContent?.trim();
      if (text && text.length < 50) {
        addDevice(text);
      }
    });
  }
  
  const devices = Array.from(deviceMap.values());
  console.log(`Scraped ${devices.length} unique ${deviceType} devices:`, devices);
  return devices;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'EXECUTE_STEP') {
    const step = message.payload.step as NavigationStep;
    
    executeStep(step).then(success => {
      sendResponse({ success });
    });
    
    return true; // Keep channel open for async response
  }
  
  if (message.type === 'SCRAPE_DEVICES') {
    const deviceType = message.payload.deviceType as 'iphone' | 'android';
    const devices = scrapeDeviceList(deviceType);
    sendResponse({ success: true, devices });
    return true;
  }
  
  return false;
});

console.log('Ahamo Navigation Extension content script loaded on:', window.location.href);
