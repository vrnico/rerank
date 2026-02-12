/**
 * Rerank Everything - Popup Script
 * Handles the extension popup UI: toggle on/off and display stats
 */

const DEFAULT_BLOCKED_KEYWORDS = ["prank", "gone wrong", "you won't believe", "shocking", "clickbait", "NOT CLICKBAIT"];
const DEFAULT_BOOSTED_KEYWORDS = ["tutorial", "explained", "how to", "documentary", "educational", "deep dive"];
const DEFAULT_BLOCKED_CHANNELS = [];
const DEFAULT_BOOSTED_CHANNELS = [];

document.addEventListener("DOMContentLoaded", () => {
  const enabledToggle = document.getElementById("enabled");
  const hiddenCountEl = document.getElementById("hidden-count");
  const boostedCountEl = document.getElementById("boosted-count");

  // Load saved state and stats from storage
  chrome.storage.local.get(
    ["enabled", "hiddenCount", "boostedCount"],
    (result) => {
      enabledToggle.checked = result.enabled !== false; // default: on
      hiddenCountEl.textContent = result.hiddenCount || 0;
      boostedCountEl.textContent = result.boostedCount || 0;
    }
  );

  // Save state when the toggle is clicked
  enabledToggle.addEventListener("change", () => {
    chrome.storage.local.set({ enabled: enabledToggle.checked });
  });

  // ---- Settings UI ----

  const settingsToggle = document.getElementById("settings-toggle");
  const settingsSection = document.getElementById("settings-section");
  const toggleArrow = document.getElementById("toggle-arrow");

  const blockedKeywordsEl = document.getElementById("blocked-keywords");
  const boostedKeywordsEl = document.getElementById("boosted-keywords");
  const blockedChannelsEl = document.getElementById("blocked-channels");
  const boostedChannelsEl = document.getElementById("boosted-channels");

  const saveBtn = document.getElementById("save-settings");
  const resetBtn = document.getElementById("reset-settings");
  const saveStatus = document.getElementById("save-status");

  // Toggle settings section visibility
  settingsToggle.addEventListener("click", () => {
    settingsSection.classList.toggle("open");
    toggleArrow.classList.toggle("open");
  });

  // Populate textareas from storage on popup open
  chrome.storage.local.get(
    ["blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels"],
    (result) => {
      blockedKeywordsEl.value = (result.blockedKeywords || DEFAULT_BLOCKED_KEYWORDS).join("\n");
      boostedKeywordsEl.value = (result.boostedKeywords || DEFAULT_BOOSTED_KEYWORDS).join("\n");
      blockedChannelsEl.value = (result.blockedChannels || DEFAULT_BLOCKED_CHANNELS).join("\n");
      boostedChannelsEl.value = (result.boostedChannels || DEFAULT_BOOSTED_CHANNELS).join("\n");
    }
  );

  // Parse a textarea value into a clean array of non-empty trimmed lines
  function parseTextarea(value) {
    return value
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  // Save settings to chrome.storage.local
  saveBtn.addEventListener("click", () => {
    const data = {
      blockedKeywords: parseTextarea(blockedKeywordsEl.value),
      boostedKeywords: parseTextarea(boostedKeywordsEl.value),
      blockedChannels: parseTextarea(blockedChannelsEl.value),
      boostedChannels: parseTextarea(boostedChannelsEl.value)
    };
    chrome.storage.local.set(data, () => {
      saveStatus.textContent = "Saved!";
      setTimeout(() => {
        saveStatus.textContent = "";
      }, 1500);
    });
  });

  // Reset to defaults
  resetBtn.addEventListener("click", () => {
    const data = {
      blockedKeywords: DEFAULT_BLOCKED_KEYWORDS,
      boostedKeywords: DEFAULT_BOOSTED_KEYWORDS,
      blockedChannels: DEFAULT_BLOCKED_CHANNELS,
      boostedChannels: DEFAULT_BOOSTED_CHANNELS
    };
    chrome.storage.local.set(data, () => {
      blockedKeywordsEl.value = DEFAULT_BLOCKED_KEYWORDS.join("\n");
      boostedKeywordsEl.value = DEFAULT_BOOSTED_KEYWORDS.join("\n");
      blockedChannelsEl.value = DEFAULT_BLOCKED_CHANNELS.join("\n");
      boostedChannelsEl.value = DEFAULT_BOOSTED_CHANNELS.join("\n");
      saveStatus.textContent = "Saved!";
      setTimeout(() => {
        saveStatus.textContent = "";
      }, 1500);
    });
  });
});
