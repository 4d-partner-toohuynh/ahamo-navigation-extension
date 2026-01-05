# Ahamo Navigation Extension

A Chrome extension for automating navigation through ahamo application pages. This extension provides a UI with pre-configured navigation paths based on the ahamo application flow tree.

## Features

- **Environment Switching**: Switch between Production, FT, and M environments
- **Pre-configured Navigation Paths**: Navigate to specific pages with a single click
- **Automated Form Filling**: Automatically selects options and clicks buttons to reach target pages
- **Vue-compatible**: Works with Vue.js rendered pages using multiple click strategies

## Supported Navigation Flows

### MNP + Terminal Purchase
- iPhone Selection
- Android Selection
- Used Device Selection

### MNP + SIM Only
- eSIM Check
- SIM Card Check

### New Contract + Terminal
- iPhone Selection
- Android Selection

### New Contract + SIM Only
- eSIM Check
- SIM Card Check

### Plan Change (docomo)
- Account Select

## Installation

### Development Build

1. Install dependencies:
   ```bash
   npm install
   ```

2. Build the extension:
   ```bash
   npm run build
   ```

3. Load the extension in Chrome:
   - Open `chrome://extensions/`
   - Enable "Developer mode"
   - Click "Load unpacked"
   - Select the `dist` folder

### Development Mode

For development with auto-rebuild:
```bash
npm run dev
```

## Usage

1. Click the extension icon in Chrome toolbar
2. Select the target environment (Production, FT, or M)
3. Click on a navigation button to automatically navigate to that page
4. The extension will open a new tab and execute all required steps

## Project Structure

```
ahamo-navigation-extension/
├── src/
│   ├── background/       # Background service worker
│   ├── content/          # Content script for DOM automation
│   ├── popup/            # Extension popup UI
│   ├── config/           # Navigation configuration JSON
│   ├── types/            # TypeScript type definitions
│   ├── icons/            # Extension icons
│   └── manifest.json     # Chrome extension manifest
├── dist/                 # Built extension (load this in Chrome)
├── package.json
├── tsconfig.json
└── webpack.config.js
```

## Configuration

Navigation paths are defined in `src/config/navigation.json`. Each route contains:
- `id`: Unique identifier
- `name`: Display name
- `description`: Brief description
- `targetUrl`: Final destination URL
- `steps`: Array of automation steps

### Step Types

- `navigate`: Navigate to a URL
- `click`: Click an element
- `wait`: Wait for a condition
- `assertUrl`: Assert current URL contains a pattern

### Selector Strategies

Each click step can use multiple selector strategies:
- `css`: CSS selector
- `text`: Text content match
- `role`: ARIA role
- `xpath`: XPath expression

## Environments

| Environment | Base URL |
|-------------|----------|
| Production | https://ahamo.com |
| FT | https://ahamo.com/_ft |
| M | https://ve.m.ahamo.com |

## License

MIT
