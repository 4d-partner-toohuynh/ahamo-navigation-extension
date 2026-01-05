export interface NavigationStep {
  type: 'click' | 'wait' | 'navigate' | 'assertUrl';
  label: string;
  target?: TargetSelector;
  value?: string;
  waitFor?: WaitCondition;
  timeoutMs?: number;
}

export interface TargetSelector {
  strategies: SelectorStrategy[];
  preferredIndex: number;
}

export interface SelectorStrategy {
  kind: 'css' | 'text' | 'role' | 'xpath';
  selector: string;
  scopeCss?: string;
}

export interface WaitCondition {
  type: 'selector' | 'url' | 'delay';
  value: string | number;
}

export interface NavigationRoute {
  id: string;
  name: string;
  description: string;
  targetUrl: string;
  steps: NavigationStep[];
}

export interface NavigationCategory {
  id: string;
  name: string;
  routes: NavigationRoute[];
  children?: NavigationCategory[];
}

export interface NavigationConfig {
  schemaVersion: string;
  environments: Environment[];
  categories: NavigationCategory[];
}

export interface Environment {
  id: string;
  name: string;
  baseUrl: string;
  pathPrefix?: string;
}

export interface AutomationMessage {
  type: 'START_AUTOMATION' | 'EXECUTE_STEP' | 'AUTOMATION_COMPLETE' | 'AUTOMATION_ERROR' | 'STEP_COMPLETE';
  payload?: unknown;
}

export interface StartAutomationPayload {
  environment: Environment;
  route: NavigationRoute;
}

export interface ExecuteStepPayload {
  step: NavigationStep;
  stepIndex: number;
}

export interface StepCompletePayload {
  stepIndex: number;
  success: boolean;
  error?: string;
}

export interface ScrapedDevice {
  name: string;
  type: 'iphone' | 'android';
  manufacturer?: string;
  price?: string;
}

export interface DeviceCatalog {
  iphone: ScrapedDevice[];
  android: ScrapedDevice[];
  lastUpdated: string;
}
