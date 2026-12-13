/**
 * Stateless Manifest V3 Service Worker for 17 Sudoku Side Panel.
 * Stores no global mutable state and configures clicking the toolbar icon
 * to open the Chrome Side Panel directly.
 */

async function configureSidePanelBehavior(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('[17sudoku] Failed to configure side panel behavior:', err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  void configureSidePanelBehavior();
});

void configureSidePanelBehavior();
