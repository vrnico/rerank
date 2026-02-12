/**
 * Rerank Everything - Background Service Worker
 * Handles toolbar badge updates showing how many videos were filtered.
 */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'updateBadge' && sender.tab) {
    const count = msg.hiddenCount || 0;
    chrome.action.setBadgeText({
      text: count > 0 ? String(count) : '',
      tabId: sender.tab.id
    });
    chrome.action.setBadgeBackgroundColor({
      color: '#e53935',
      tabId: sender.tab.id
    });
  }

  if (msg.type === 'extensionDisabled' && sender.tab) {
    chrome.action.setBadgeText({ text: '', tabId: sender.tab.id });
  }
});
