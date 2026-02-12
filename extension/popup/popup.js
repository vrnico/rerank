/**
 * Rerank Everything - Popup Script
 * Handles modes, settings, and stats display
 */

// ============================================================
// MODE DEFINITIONS - Each mode has boost/block keywords that
// aggressively reshape the feed toward a specific topic
// ============================================================

const MODES = {
  off: {
    label: "Off",
    description: "No filtering. YouTube's default feed.",
    boostedKeywords: [],
    blockedKeywords: [],
    boostedChannels: [],
    blockedChannels: []
  },
  growth: {
    label: "Growth",
    description: "Personal development, productivity, health, finance, learning.",
    boostedKeywords: [
      "personal development", "self improvement", "productivity", "motivation",
      "mindset", "habits", "discipline", "goal setting", "morning routine",
      "meditation", "stoicism", "journaling", "reading list", "book summary",
      "book review", "financial literacy", "investing", "budgeting", "wealth",
      "passive income", "side hustle", "entrepreneurship", "startup",
      "fitness", "workout", "nutrition", "mental health", "therapy",
      "communication skills", "public speaking", "leadership",
      "how to learn", "study tips", "career advice", "interview tips",
      "deep work", "focus", "time management", "atomic habits"
    ],
    blockedKeywords: [
      "prank", "gone wrong", "mukbang", "asmr eating",
      "drama", "beef", "diss track", "reaction video",
      "unboxing haul", "try not to laugh", "challenge gone",
      "clickbait", "not clickbait", "storytime", "tea", "spill"
    ],
    boostedChannels: [],
    blockedChannels: []
  },
  music: {
    label: "Music",
    description: "Instrumental, lo-fi, jazz, classical, ambient, music production.",
    boostedKeywords: [
      "instrumental", "lo-fi", "lofi", "lo fi", "jazz", "classical",
      "ambient", "chill", "beats", "piano", "guitar", "acoustic",
      "orchestra", "symphony", "soundtrack", "film score", "ost",
      "music production", "beat making", "mixing", "mastering",
      "music theory", "chord progression", "songwriting",
      "vinyl", "album review", "live performance", "concert",
      "hip hop instrumental", "r&b", "soul", "funk", "blues",
      "electronic", "synth", "synthwave", "chillhop",
      "study music", "focus music", "coding music", "work music",
      "playlist", "mix", "hour mix", "full album"
    ],
    blockedKeywords: [
      "prank", "gone wrong", "drama", "beef", "diss",
      "mukbang", "try not to", "reaction", "challenge"
    ],
    boostedChannels: [],
    blockedChannels: []
  },
  news: {
    label: "News",
    description: "Politics, economics, world affairs, analysis, journalism.",
    boostedKeywords: [
      "politics", "policy", "legislation", "congress", "senate",
      "election", "democracy", "geopolitics", "foreign policy",
      "economics", "economy", "inflation", "gdp", "federal reserve",
      "interest rates", "stock market", "trade", "tariffs", "sanctions",
      "analysis", "breakdown", "explained", "investigation",
      "journalism", "report", "interview", "press conference",
      "supreme court", "regulation", "climate policy", "immigration",
      "healthcare policy", "education policy", "housing crisis",
      "technology regulation", "antitrust", "privacy law",
      "world news", "international", "united nations",
      "documentary", "deep dive", "long form"
    ],
    blockedKeywords: [
      "prank", "mukbang", "asmr", "unboxing",
      "try not to laugh", "challenge", "vlog haul",
      "storytime", "grwm", "get ready with me"
    ],
    boostedChannels: [],
    blockedChannels: []
  },
  tech: {
    label: "Tech",
    description: "Programming, AI, hardware, startups, software engineering.",
    boostedKeywords: [
      "programming", "coding", "developer", "software engineering",
      "javascript", "python", "rust", "typescript", "react", "node",
      "tutorial", "how to code", "web development", "app development",
      "machine learning", "artificial intelligence", "ai", "llm",
      "deep learning", "neural network", "gpt", "claude", "openai",
      "startup", "saas", "indie hacker", "side project",
      "linux", "terminal", "command line", "devops", "docker",
      "cybersecurity", "hacking", "ctf", "security",
      "hardware", "raspberry pi", "arduino", "3d printing",
      "tech review", "benchmark", "comparison", "specs",
      "open source", "github", "git", "api", "database",
      "system design", "architecture", "algorithms", "data structures",
      "computer science", "explained"
    ],
    blockedKeywords: [
      "prank", "gone wrong", "mukbang", "drama",
      "try not to", "challenge", "storytime",
      "grwm", "haul", "unboxing toys"
    ],
    boostedChannels: [],
    blockedChannels: []
  },
  custom: {
    label: "Custom",
    description: "Your own keywords and channels from the settings below.",
    boostedKeywords: [],
    blockedKeywords: [],
    boostedChannels: [],
    blockedChannels: []
  }
};

const MODE_DESCRIPTIONS = {};
Object.keys(MODES).forEach(k => { MODE_DESCRIPTIONS[k] = MODES[k].description; });

const DEFAULT_BLOCKED_KEYWORDS = ["prank", "gone wrong", "you won't believe", "shocking", "clickbait", "NOT CLICKBAIT"];
const DEFAULT_BOOSTED_KEYWORDS = ["tutorial", "explained", "how to", "documentary", "educational", "deep dive"];
const DEFAULT_BLOCKED_CHANNELS = [];
const DEFAULT_BOOSTED_CHANNELS = [];

document.addEventListener("DOMContentLoaded", () => {
  const enabledToggle = document.getElementById("enabled");
  const hiddenCountEl = document.getElementById("hidden-count");
  const boostedCountEl = document.getElementById("boosted-count");
  const modeDescEl = document.getElementById("mode-description");
  const modeBtns = document.querySelectorAll(".mode-btn");
  const hiddenListEl = document.getElementById("hidden-list");
  const hiddenListToggle = document.getElementById("hidden-list-toggle");
  const hiddenListArrow = document.getElementById("hidden-list-arrow");
  const hiddenListSection = document.getElementById("hidden-list-section");

  // Load saved state, stats, mode, and hidden list
  chrome.storage.local.get(
    ["enabled", "hiddenCount", "boostedCount", "activeMode", "hiddenTitles"],
    (result) => {
      enabledToggle.checked = result.enabled !== false;
      hiddenCountEl.textContent = result.hiddenCount || 0;
      boostedCountEl.textContent = result.boostedCount || 0;

      const activeMode = result.activeMode || "off";
      setActiveMode(activeMode, false);

      // Show hidden titles list
      const titles = result.hiddenTitles || [];
      if (titles.length > 0) {
        hiddenListSection.style.display = "block";
        hiddenListEl.innerHTML = titles.map(t =>
          '<div class="hidden-item">' + escapeHtml(t) + '</div>'
        ).join("");
      } else {
        hiddenListSection.style.display = "none";
      }
    }
  );

  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // Toggle hidden list
  hiddenListToggle.addEventListener("click", () => {
    hiddenListEl.classList.toggle("open");
    hiddenListArrow.classList.toggle("open");
  });

  // Save state when the toggle is clicked
  enabledToggle.addEventListener("change", () => {
    chrome.storage.local.set({ enabled: enabledToggle.checked });
  });

  // ---- Live Updates: refresh stats and hidden list whenever storage changes ----
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;

    if (changes.hiddenCount) {
      hiddenCountEl.textContent = changes.hiddenCount.newValue || 0;
    }
    if (changes.boostedCount) {
      boostedCountEl.textContent = changes.boostedCount.newValue || 0;
    }
    if (changes.hiddenTitles) {
      const titles = changes.hiddenTitles.newValue || [];
      if (titles.length > 0) {
        hiddenListSection.style.display = "block";
        hiddenListEl.innerHTML = titles.map(t =>
          '<div class="hidden-item">' + escapeHtml(t) + '</div>'
        ).join("");
        // Auto-open the list when new results come in from a mode switch
        hiddenListEl.classList.add("open");
        hiddenListArrow.classList.add("open");
      } else {
        hiddenListSection.style.display = "none";
        hiddenListEl.innerHTML = "";
        hiddenListEl.classList.remove("open");
        hiddenListArrow.classList.remove("open");
      }
    }
  });

  // ---- Mode Selection ----

  function setActiveMode(modeName, save) {
    modeBtns.forEach(btn => {
      btn.classList.toggle("active", btn.dataset.mode === modeName);
    });
    modeDescEl.textContent = MODE_DESCRIPTIONS[modeName] || "";

    if (save) {
      // Build the effective keywords by combining mode + custom settings
      const mode = MODES[modeName];
      chrome.storage.local.get(
        ["blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels"],
        (result) => {
          const customBlocked = result.blockedKeywords || [];
          const customBoosted = result.boostedKeywords || [];
          const customBlockedCh = result.blockedChannels || [];
          const customBoostedCh = result.boostedChannels || [];

          chrome.storage.local.set({
            activeMode: modeName,
            // Merge mode keywords with custom keywords
            effectiveBlockedKeywords: [...new Set([...mode.blockedKeywords, ...customBlocked])],
            effectiveBoostedKeywords: [...new Set([...mode.boostedKeywords, ...customBoosted])],
            effectiveBlockedChannels: [...new Set([...mode.blockedChannels, ...customBlockedCh])],
            effectiveBoostedChannels: [...new Set([...mode.boostedChannels, ...customBoostedCh])]
          });
        }
      );
    }
  }

  modeBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      setActiveMode(btn.dataset.mode, true);
    });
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

  settingsToggle.addEventListener("click", () => {
    settingsSection.classList.toggle("open");
    toggleArrow.classList.toggle("open");
  });

  // Populate textareas from storage
  chrome.storage.local.get(
    ["blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels"],
    (result) => {
      blockedKeywordsEl.value = (result.blockedKeywords || DEFAULT_BLOCKED_KEYWORDS).join("\n");
      boostedKeywordsEl.value = (result.boostedKeywords || DEFAULT_BOOSTED_KEYWORDS).join("\n");
      blockedChannelsEl.value = (result.blockedChannels || DEFAULT_BLOCKED_CHANNELS).join("\n");
      boostedChannelsEl.value = (result.boostedChannels || DEFAULT_BOOSTED_CHANNELS).join("\n");
    }
  );

  function parseTextarea(value) {
    return value.split("\n").map(l => l.trim()).filter(l => l.length > 0);
  }

  saveBtn.addEventListener("click", () => {
    const data = {
      blockedKeywords: parseTextarea(blockedKeywordsEl.value),
      boostedKeywords: parseTextarea(boostedKeywordsEl.value),
      blockedChannels: parseTextarea(blockedChannelsEl.value),
      boostedChannels: parseTextarea(boostedChannelsEl.value)
    };
    chrome.storage.local.set(data, () => {
      // Re-apply the current mode with the new custom keywords
      chrome.storage.local.get(["activeMode"], (r) => {
        setActiveMode(r.activeMode || "custom", true);
      });
      saveStatus.textContent = "Saved!";
      setTimeout(() => { saveStatus.textContent = ""; }, 1500);
    });
  });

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
      saveStatus.textContent = "Reset!";
      setTimeout(() => { saveStatus.textContent = ""; }, 1500);
    });
  });
});
