/**
 * Rerank Everything - Content Script
 * This runs on every YouTube page and is the main entry point.
 *
 * The pipeline:
 * 1. SCRAPE  - Find all video cards on the page, extract DOM elements and data
 * 2. FILTER  - Remove videos that match our block rules
 * 3. RERANK  - Score the remaining videos and reorder them
 * 4. RENDER  - Update the page to reflect our new feed order
 */

// ============================================================
// CONFIG FLAGS
// ============================================================
//
// DEBUG (boolean)
//   - true:  Verbose console logging for development/debugging
//   - false: Minimal logging (only startup message)
//   - Default: false
//
// MAX_CARDS (number)
//   - Maximum number of unique video cards to process
//   - Limits how many videos we extract and reorder
//   - Default: 25
//
// STOP_LOADING_AFTER_MAX (boolean)
//   - true:  Stop YouTube from loading more videos after MAX_CARDS reached
//            Prevents page mutations from undoing reordering
//   - false: YouTube continues infinite scroll normally
//   - Default: true
//
// ============================================================

const DEBUG = false;
const MAX_CARDS = 25;
const STOP_LOADING_AFTER_MAX = true;

const DEFAULT_BLOCKED_KEYWORDS = ["prank", "gone wrong", "you won't believe", "shocking", "clickbait", "NOT CLICKBAIT"];
const DEFAULT_BOOSTED_KEYWORDS = ["tutorial", "explained", "how to", "documentary", "educational", "deep dive"];
const DEFAULT_BLOCKED_CHANNELS = [];
const DEFAULT_BOOSTED_CHANNELS = [];

// Logging helper - only logs when DEBUG is true
function log(...args) {
  if (DEBUG) console.log("[Rerank]", ...args);
}

// State tracking
let isProcessing = false;
let processedVideoIds = new Set();
let loadingStopped = false;

console.log("[Rerank] Ready. DEBUG=" + DEBUG + ", MAX_CARDS=" + MAX_CARDS + ", STOP_LOADING_AFTER_MAX=" + STOP_LOADING_AFTER_MAX);

// ============================================================
// SELECTORS - Based on DeArrow's comprehensive YouTube DOM knowledge
// These handle desktop, mobile, and various YouTube layouts
// ============================================================

const VIDEO_CARD_SELECTORS = [
  "ytd-rich-item-renderer",
  "ytd-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-playlist-video-renderer",
  "ytd-compact-playlist-renderer",
  "ytd-rich-grid-media",
  "ytd-movie-renderer",
  "ytd-compact-movie-renderer",
  "ytd-grid-movie-renderer",
  "ytd-radio-renderer",
  "ytd-compact-radio-renderer",
  "ytd-playlist-renderer",
  "ytd-grid-playlist-renderer",
  "ytd-reel-item-renderer",
  "ytd-structured-description-video-lockup-renderer",
  "yt-lockup-view-model"
].join(", ");

const THUMBNAIL_SELECTORS = [
  "ytd-thumbnail:not([hidden]) img",
  "ytd-playlist-thumbnail yt-image:not(.blurred-image) img",
  "yt-img-shadow.ytd-hero-playlist-thumbnail-renderer img",
  "yt-thumbnail-view-model *:not(.ytThumbnailViewModelBlurredImage) img",
  ".ux-thumb-wrap img",
  "yt-img-shadow img",
  "img.video-thumbnail-img"
];

const TITLE_SELECTORS = [
  "#video-title",
  "#movie-title",
  "#description #title",
  ".yt-lockup-metadata-view-model-wiz__title .yt-core-attributed-string",
  ".yt-lockup-metadata-view-model__title .yt-core-attributed-string",
  ".ShortsLockupViewModelHostMetadataTitle .yt-core-attributed-string",
  ".title",
  ".yt-uix-tile-link",
  ".lohp-video-link"
];

const CHANNEL_SELECTORS = [
  "ytd-channel-name #text",
  "ytd-channel-name yt-formatted-string",
  "#channel-name #text",
  "#channel-name yt-formatted-string",
  ".channel-name",
  ".yt-channel-title",
  "ytd-video-meta-block ytd-channel-name a",
  "yt-formatted-string.ytd-channel-name"
];

// ============================================================
// EXTRACTION FUNCTIONS
// ============================================================

function extractThumbnailImg(cardElement) {
  for (const selector of THUMBNAIL_SELECTORS) {
    const img = cardElement.querySelector(selector);
    if (img && img.src) return img;
  }
  return null;
}

function extractThumbnailContainer(cardElement) {
  const containerSelectors = [
    "ytd-thumbnail",
    "ytd-playlist-thumbnail",
    "yt-thumbnail-view-model",
    ".ux-thumb-wrap",
    ".thumbnail-container"
  ];
  
  for (const selector of containerSelectors) {
    const container = cardElement.querySelector(selector);
    if (container) return container;
  }
  return null;
}

function extractTitleEl(cardElement) {
  for (const selector of TITLE_SELECTORS) {
    const el = cardElement.querySelector(selector);
    if (el && el.textContent) return el;
  }
  return null;
}

function extractChannelName(cardElement) {
  for (const selector of CHANNEL_SELECTORS) {
    const el = cardElement.querySelector(selector);
    if (el && el.textContent) {
      return el.textContent.trim();
    }
  }
  return null;
}

function extractChannelLogo(cardElement) {
  const logoSelectors = [
    "ytd-channel-avatar img",
    "yt-img-shadow.channel-avatar img",
    "ytd-channel-name img",
    "#channel-thumbnail img",
    "a.yt-simple-endpoint img",
    ".channel-avatar img"
  ];
  
  for (const selector of logoSelectors) {
    const img = cardElement.querySelector(selector);
    if (img && img.src) return img;
  }
  return null;
}

function extractVideoLink(cardElement) {
  const linkSelectors = [
    "a#thumbnail",
    "a#video-title",
    "a[href*='watch?v=']",
    "a[href*='shorts/']",
    "a.yt-uix-tile-link",
    "a.yt-simple-endpoint"
  ];
  
  for (const selector of linkSelectors) {
    const link = cardElement.querySelector(selector);
    if (link && link.href) return link;
  }
  return null;
}

function extractVideoId(linkEl) {
  if (!linkEl || !linkEl.href) return null;
  
  const url = linkEl.href;
  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (watchMatch) return watchMatch[1];
  
  const shortsMatch = url.match(/\/shorts\/([a-zA-Z0-9_-]{11})/);
  if (shortsMatch) return shortsMatch[1];
  
  return null;
}

function extractViewCount(cardElement) {
  const metadataSelectors = [
    "ytd-video-meta-block #metadata-line",
    "#metadata-line",
    ".metadata-line",
    "ytd-grid-video-renderer #metadata-line"
  ];
  
  for (const selector of metadataSelectors) {
    const el = cardElement.querySelector(selector);
    if (el) {
      const text = el.textContent;
      const viewMatch = text.match(/(\d[\d,.]*\s*(views?|views))/i);
      if (viewMatch) return viewMatch[0];
    }
  }
  return null;
}

// ============================================================
// SCRAPE VIDEO DATA
// Find all video cards and extract their DOM elements and data
// Deduplicates by videoId and limits to MAX_CARDS
// ============================================================

function scrapeVideoData() {
  const seenVideoIds = new Set();
  const cards = [];
  let duplicatesSkipped = 0;
  const videoElements = document.querySelectorAll(VIDEO_CARD_SELECTORS);

  videoElements.forEach((element) => {
    if (cards.length >= MAX_CARDS) return;
    
    const titleEl = extractTitleEl(element);
    if (!titleEl) return;
    
    const thumbnailImg = extractThumbnailImg(element);
    const thumbnailContainer = extractThumbnailContainer(element);
    const channelName = extractChannelName(element);
    const channelLogo = extractChannelLogo(element);
    const linkEl = extractVideoLink(element);
    const videoId = extractVideoId(linkEl);
    const viewCount = extractViewCount(element);

    if (videoId && seenVideoIds.has(videoId)) {
      duplicatesSkipped++;
      return;
    }
    if (videoId) {
      seenVideoIds.add(videoId);
    }

    cards.push({
      dom: {
        card: element,
        thumbnailImg: thumbnailImg,
        thumbnailContainer: thumbnailContainer,
        titleEl: titleEl,
        channelLogo: channelLogo,
        linkEl: linkEl
      },
      data: {
        title: (titleEl.textContent || "").trim(),
        channelName: channelName || "",
        thumbnailSrc: thumbnailImg?.src || null,
        channelLogoSrc: channelLogo?.src || null,
        videoId: videoId,
        viewCount: viewCount
      },
      visible: true,
      score: 0,
      originalIndex: cards.length
    });
  });

  log("Duplicates skipped:", duplicatesSkipped);
  log("Unique cards extracted:", cards.length, "(max:", MAX_CARDS + ")");

  return cards;
}

// ============================================================
// FIND CONTAINER
// YouTube uses different container layouts for different pages
// ============================================================

function findContainer(card) {
  let container = card.dom.card.parentElement;
  
  while (container) {
    const tagName = container.tagName.toLowerCase();
    
    if (
      tagName === "ytd-rich-grid-renderer" ||
      tagName === "ytd-item-section-renderer" ||
      tagName === "ytd-section-list-renderer" ||
      tagName === "ytd-watch-next-secondary-results-renderer" ||
      tagName === "ytd-shelf-renderer" ||
      tagName === "ytd-expanded-shelf-contents-renderer" ||
      tagName === "ytd-grid-renderer" ||
      tagName === "ytd-playlist-panel-renderer" ||
      tagName.startsWith("ytd-") && container.getAttribute("role") === "main"
    ) {
      return container;
    }
    
    if (tagName === "body") break;
    container = container.parentElement;
  }
  
  return card.dom.card.parentElement;
}

// ============================================================
// STEP 2: FILTER
// Decide which videos to hide based on block rules
// ============================================================

const BLOCK_RULES = {
  blockedChannels: [],
  blockedKeywords: []
};

const patternFiltersEnabled = true;

// ============================================================
// PATTERN DETECTION - Smart clickbait and quality filters
// ============================================================

function isAllCaps(title) {
  const letters = title.replace(/[^a-zA-Z]/g, '');
  if (letters.length < 5) return false;
  const upperCount = (title.match(/[A-Z]/g) || []).length;
  return upperCount / letters.length > 0.6;
}

function hasExcessivePunctuation(title) {
  return /[!?]{3,}/.test(title) || /\.{4,}/.test(title);
}

function hasClickbaitPhrases(title) {
  const phrases = [
    "you won't believe", "gone wrong", "gone sexual",
    "not clickbait", "shocking", "insane", "destroyed",
    "exposed", "caught on camera", "emotional",
    "must watch", "life hack", "i'm done", "it's over"
  ];
  const lower = title.toLowerCase();
  return phrases.find(p => lower.includes(p)) || null;
}

function detectPatterns(title) {
  const patterns = [];
  if (isAllCaps(title)) patterns.push("ALL_CAPS");
  if (hasExcessivePunctuation(title)) patterns.push("EXCESSIVE_PUNCTUATION");
  const clickbaitPhrase = hasClickbaitPhrases(title);
  if (clickbaitPhrase) patterns.push("CLICKBAIT: " + clickbaitPhrase);
  return patterns;
}

function filterCards(cards) {
  return cards.map((card) => {
    const titleLower = card.data.title.toLowerCase();
    const channelLower = card.data.channelName.toLowerCase();

    const channelBlocked = BLOCK_RULES.blockedChannels.some((ch) =>
      channelLower.includes(ch.toLowerCase())
    );

    const keywordBlocked = BLOCK_RULES.blockedKeywords.some((kw) =>
      titleLower.includes(kw.toLowerCase())
    );

    card.patterns = detectPatterns(card.data.title);
    const patternBlocked = patternFiltersEnabled && card.patterns.length > 0;

    card.visible = !channelBlocked && !keywordBlocked && !patternBlocked;
    return card;
  });
}

// ============================================================
// STEP 3: RERANKER
// Score videos and sort them (scoring logic to be implemented later)
// ============================================================

const BOOST_RULES = {
  boostedKeywords: [],
  boostedChannels: []
};

function rerankCards(cards) {
  return cards
    .map((card) => {
      if (!card.visible) return card;

      let score = 0;
      const titleLower = card.data.title.toLowerCase();
      const channelLower = card.data.channelName.toLowerCase();

      const keywordBoosts = [];
      const penalties = [];
      let channelBoost = false;

      BOOST_RULES.boostedKeywords.forEach((kw) => {
        if (titleLower.includes(kw.toLowerCase())) {
          score += 10;
          keywordBoosts.push(kw);
        }
      });

      BOOST_RULES.boostedChannels.forEach((ch) => {
        if (channelLower.includes(ch.toLowerCase())) {
          score += 20;
          channelBoost = true;
        }
      });

      // Apply pattern penalties
      const patterns = card.patterns || detectPatterns(card.data.title);
      patterns.forEach((pattern) => {
        if (pattern === "ALL_CAPS") {
          score -= 15;
          penalties.push("ALL_CAPS (-15)");
        } else if (pattern === "EXCESSIVE_PUNCTUATION") {
          score -= 10;
          penalties.push("EXCESSIVE_PUNCTUATION (-10)");
        } else if (pattern.startsWith("CLICKBAIT:")) {
          score -= 10;
          penalties.push(pattern + " (-10)");
        }
      });

      // Score floor: never go below -50
      if (score < -50) score = -50;

      card.score = score;
      card.scoreBreakdown = {
        keywordBoosts: keywordBoosts,
        channelBoost: channelBoost,
        penalties: penalties,
        total: card.score
      };
      return card;
    })
    .sort((a, b) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      return b.score - a.score;
    });
}

// ============================================================
// STEP 4: REORDER VIDEOS
// Move DOM nodes to reflect the new order
// ============================================================

function reorderVideos(cards) {
  if (cards.length === 0) return;

  const containerGroups = new Map();
  
  cards.forEach((card) => {
    const container = findContainer(card);
    if (!container) return;
    
    const key = container.tagName + "_" + container.className;
    if (!containerGroups.has(key)) {
      containerGroups.set(key, { container, cards: [] });
    }
    containerGroups.get(key).cards.push(card);
  });

  containerGroups.forEach((group) => {
    const { container, cards: groupCards } = group;
    
    const visibleCards = groupCards.filter((c) => c.visible);
    const hiddenCards = groupCards.filter((c) => !c.visible);

    visibleCards.forEach((card) => {
      card.dom.card.classList.remove("rerank-hidden");
      if (card.score > 0) {
        card.dom.card.classList.add("rerank-boosted");
      } else {
        card.dom.card.classList.remove("rerank-boosted");
      }
    });

    hiddenCards.forEach((card) => {
      card.dom.card.classList.add("rerank-hidden");
      card.dom.card.classList.remove("rerank-boosted");
    });

    visibleCards.forEach((card) => {
      container.appendChild(card.dom.card);
    });

    hiddenCards.forEach((card) => {
      container.appendChild(card.dom.card);
    });
  });

  const hiddenCount = cards.filter((c) => !c.visible).length;
  const boostedCount = cards.filter((c) => c.visible && c.score > 0).length;

  chrome.storage.local.set({
    hiddenCount: hiddenCount,
    boostedCount: boostedCount
  });

  // Update toolbar badge
  try {
    chrome.runtime.sendMessage({
      type: 'updateBadge',
      hiddenCount: hiddenCount
    });
  } catch (e) {
    // Badge update is non-critical
  }

  log("Hidden:", hiddenCount, "Boosted:", boostedCount);
}

// ============================================================
// DEBUG HELPER - Print extracted data for inspection
// ============================================================

function debugLogCards(cards) {
  if (!DEBUG) return;
  console.log("[Rerank Everything] Extracted Video Cards:");
  cards.slice(0, 5).forEach((card, i) => {
    console.log("  Card " + i + ":");
    console.log("    Title: " + card.data.title);
    console.log("    Channel: " + card.data.channelName);
    console.log("    Video ID: " + card.data.videoId);
    console.log("    Thumbnail: " + (card.data.thumbnailSrc ? "YES" : "NO"));
    console.log("    Channel Logo: " + (card.data.channelLogoSrc ? "YES" : "NO"));
  });
}

// ============================================================
// MAIN PIPELINE
// ============================================================

function runPipeline() {
  if (isProcessing) return;
  
  chrome.storage.local.get(["enabled", "blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels"], (result) => {
    if (result.enabled === false) {
      log("Extension is disabled");
      document.documentElement.classList.remove("rerank-active");
      document.querySelectorAll(".rerank-hidden, .rerank-boosted").forEach((el) => {
        el.classList.remove("rerank-hidden", "rerank-boosted");
      });
      try {
        chrome.runtime.sendMessage({ type: 'extensionDisabled' });
      } catch (e) {}
      processedVideoIds.clear();
      return;
    }

    // Apply user settings (fall back to defaults if storage is empty)
    BLOCK_RULES.blockedKeywords = result.blockedKeywords || DEFAULT_BLOCKED_KEYWORDS;
    BLOCK_RULES.blockedChannels = result.blockedChannels || DEFAULT_BLOCKED_CHANNELS;
    BOOST_RULES.boostedKeywords = result.boostedKeywords || DEFAULT_BOOSTED_KEYWORDS;
    BOOST_RULES.boostedChannels = result.boostedChannels || DEFAULT_BOOSTED_CHANNELS;

    document.documentElement.classList.add("rerank-active");
    isProcessing = true;

    log("Running pipeline...");

    const videoData = scrapeVideoData();

    if (videoData.length === 0) {
      isProcessing = false;
      return;
    }

    // Check if we have any NEW videos
    let hasNewVideos = false;
    videoData.forEach(card => {
      if (card.data.videoId && !processedVideoIds.has(card.data.videoId)) {
        hasNewVideos = true;
      }
    });

    // If no new videos, skip processing
    if (!hasNewVideos && processedVideoIds.size > 0) {
      log("No new videos, skipping");
      isProcessing = false;
      return;
    }

    // Track all seen video IDs
    videoData.forEach(card => {
      if (card.data.videoId) processedVideoIds.add(card.data.videoId);
    });
    
    debugLogCards(videoData);

    const filtered = filterCards(videoData);
    const reranked = rerankCards(filtered);
    reorderVideos(reranked);

    log("Feed updated! Total unique videos:", processedVideoIds.size);
    isProcessing = false;

    // If we've reached MAX_CARDS and STOP_LOADING_AFTER_MAX is enabled, stop YouTube
    if (STOP_LOADING_AFTER_MAX && processedVideoIds.size >= MAX_CARDS && !loadingStopped) {
      stopYouTubeLoading();
    }
  });
}

// ============================================================
// STOP YOUTUBE LOADING
// Prevents YouTube from loading more videos via infinite scroll
// ============================================================

function stopYouTubeLoading() {
  if (loadingStopped) return;
  loadingStopped = true;

  log("Stopping YouTube from loading more videos...");

  // 1. Disconnect our mutation observer to prevent re-triggering
  observer.disconnect();
  log(" - Disconnected mutation observer");

  // 2. Remove YouTube's sentinel/continuation elements that trigger infinite scroll
  // These are invisible elements at the bottom that trigger loading when they enter viewport
  const sentinelSelectors = [
    "ytd-continuation-item-renderer",
    "ytd-rich-grid-continuation-item-renderer", 
    "#continuations",
    ".continuation-item",
    "yt-next-continuation"
  ];

  let removedCount = 0;
  sentinelSelectors.forEach(selector => {
    document.querySelectorAll(selector).forEach(el => {
      el.remove();
      removedCount++;
    });
  });
  log(" - Removed " + removedCount + " sentinel elements");

  // 3. Hide any remaining continuation containers
  const continuationContainers = document.querySelectorAll(
    "ytd-item-section-renderer, ytd-rich-section-renderer"
  );
  continuationContainers.forEach(container => {
    const continuation = container.querySelector("ytd-continuation-item-renderer, button");
    if (continuation) {
      continuation.style.display = "none";
    }
  });

  // 4. Set a flag to prevent YouTube's scroll event handlers from loading more
  // This intercepts YouTube's XHR requests for more videos
  window.rerankLoadingStopped = true;

  console.log("[Rerank] YouTube loading stopped. " + processedVideoIds.size + " videos loaded.");
}

function resumeYouTubeLoading() {
  if (!loadingStopped) return;
  loadingStopped = false;
  window.rerankLoadingStopped = false;
  processedVideoIds.clear();

  // Re-connect observer
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Scroll to trigger YouTube's lazy loading
  window.scrollBy(0, 100);
  window.scrollBy(0, -100);

  console.log("[Rerank] YouTube loading resumed. Scrolling may load more videos.");
}

let debounceTimer = null;

const observer = new MutationObserver(function() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runPipeline, 1500);
});

observer.observe(document.body, {
  childList: true,
  subtree: true
});

runPipeline();

// ============================================================
// SETTINGS CHANGE LISTENER - Re-run pipeline when user saves new settings
// ============================================================

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.blockedKeywords || changes.boostedKeywords || changes.blockedChannels || changes.boostedChannels) {
    log("Settings changed, re-running pipeline...");
    processedVideoIds.clear();
    runPipeline();
  }
});

// ============================================================
// TESTING INTERFACE - Uses window.postMessage for communication
// Usage in console:
//   window.postMessage({ type: 'RERANK_TEST', command: 'shuffle' }, '*')
//   window.postMessage({ type: 'RERANK_TEST', command: 'list' }, '*')
// Or paste the helper function below into console first
// ============================================================

window.addEventListener("message", function(event) {
  if (event.source !== window) return;
  if (!event.data || event.data.type !== "RERANK_TEST") return;

  const { command, arg } = event.data;

  switch (command) {
    case "shuffle": {
      isProcessing = true;
      console.log("[Rerank] Shuffling videos...");
      const cards = scrapeVideoData();
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
      }
      cards.forEach((card, i) => { card.score = cards.length - i; });
      reorderVideos(cards);
      console.log("[Rerank] Shuffled " + cards.length + " videos!");
      isProcessing = false;
      break;
    }

    case "reverse": {
      isProcessing = true;
      console.log("[Rerank] Reversing video order...");
      const cards = scrapeVideoData();
      cards.forEach((card, i) => { card.score = cards.length - i; });
      cards.reverse();
      reorderVideos(cards);
      console.log("[Rerank] Reversed " + cards.length + " videos!");
      isProcessing = false;
      break;
    }

    case "boostChannel": {
      isProcessing = true;
      console.log("[Rerank] Boosting channel: " + arg);
      const cards = scrapeVideoData();
      cards.forEach((card) => {
        if (card.data.channelName.toLowerCase().includes(arg.toLowerCase())) {
          card.score = 1000;
          console.log("  Boosted: " + card.data.title + " by " + card.data.channelName);
        } else {
          card.score = 0;
        }
      });
      reorderVideos(cards.filter(c => c.score > 0).concat(cards.filter(c => c.score === 0)));
      isProcessing = false;
      break;
    }

    case "boostKeyword": {
      isProcessing = true;
      console.log("[Rerank] Boosting keyword: " + arg);
      const cards = scrapeVideoData();
      cards.forEach((card) => {
        if (card.data.title.toLowerCase().includes(arg.toLowerCase())) {
          card.score = 1000;
          console.log("  Boosted: " + card.data.title);
        } else {
          card.score = 0;
        }
      });
      reorderVideos(cards.filter(c => c.score > 0).concat(cards.filter(c => c.score === 0)));
      isProcessing = false;
      break;
    }

    case "hideKeyword": {
      isProcessing = true;
      console.log("[Rerank] Hiding keyword: " + arg);
      const cards = scrapeVideoData();
      let hidden = 0;
      cards.forEach((card) => {
        if (card.data.title.toLowerCase().includes(arg.toLowerCase())) {
          card.visible = false;
          hidden++;
        }
      });
      reorderVideos(cards);
      console.log("[Rerank] Hidden " + hidden + " videos");
      isProcessing = false;
      break;
    }

    case "reset": {
      isProcessing = true;
      console.log("[Rerank] Resetting order...");
      const cards = scrapeVideoData();
      cards.sort((a, b) => a.originalIndex - b.originalIndex);
      cards.forEach(c => { c.visible = true; c.score = 0; });
      reorderVideos(cards);
      console.log("[Rerank] Reset " + cards.length + " videos!");
      isProcessing = false;
      break;
    }

    case "list": {
      const cards = scrapeVideoData();
      console.log("[Rerank] Listing " + cards.length + " videos:");
      cards.forEach((card, i) => {
        console.log((i + 1) + ". [" + card.data.videoId + "] " + card.data.title + " - " + card.data.channelName);
      });
      break;
    }

    case "run": {
      processedVideoIds.clear();
      runPipeline();
      console.log("[Rerank] Pipeline re-run");
      break;
    }

    case "status": {
      console.log("[Rerank] Status:");
      console.log("  - Unique videos seen:", processedVideoIds.size);
      console.log("  - MAX_CARDS:", MAX_CARDS);
      console.log("  - DEBUG:", DEBUG);
      console.log("  - STOP_LOADING_AFTER_MAX:", STOP_LOADING_AFTER_MAX);
      console.log("  - Loading stopped:", loadingStopped);
      console.log("  - Processing:", isProcessing);
      break;
    }

    case "stopLoading": {
      stopYouTubeLoading();
      break;
    }

    case "resumeLoading": {
      resumeYouTubeLoading();
      break;
    }

    case "enable": {
      loadingStopped = false;
      window.rerankLoadingStopped = false;
      processedVideoIds.clear();
      observer.observe(document.body, { childList: true, subtree: true });
      runPipeline();
      console.log("[Rerank] Re-enabled and cleared state");
      break;
    }

    case "scores": {
      const cards = scrapeVideoData();
      const filtered = filterCards(cards);
      const scored = rerankCards(filtered);
      console.log("[Rerank] Score breakdown for all videos:");
      scored.forEach((card, i) => {
        const status = card.visible ? "VISIBLE" : "HIDDEN";
        const pats = card.patterns && card.patterns.length > 0 ? " [" + card.patterns.join(", ") + "]" : "";
        console.log("  " + (i+1) + ". [" + status + "] (score: " + card.score + ") " + card.data.title + pats);
      });
      break;
    }

    case "whyHidden": {
      const cards = scrapeVideoData();
      const filtered = filterCards(cards);
      const idx = parseInt(arg) - 1;
      if (idx < 0 || idx >= filtered.length) {
        console.log("[Rerank] Invalid index. Use rt.list() first to see indices.");
        break;
      }
      const card = filtered[idx];
      console.log("[Rerank] Why is card " + (idx+1) + " " + (card.visible ? "VISIBLE" : "HIDDEN") + "?");
      console.log("  Title: " + card.data.title);
      console.log("  Channel: " + card.data.channelName);
      console.log("  Patterns detected: " + (card.patterns && card.patterns.length > 0 ? card.patterns.join(", ") : "none"));
      console.log("  Score: " + card.score);
      if (card.scoreBreakdown) {
        console.log("  Keyword boosts: " + (card.scoreBreakdown.keywordBoosts.length > 0 ? card.scoreBreakdown.keywordBoosts.join(", ") : "none"));
        console.log("  Channel boost: " + card.scoreBreakdown.channelBoost);
        console.log("  Penalties: " + (card.scoreBreakdown.penalties.length > 0 ? card.scoreBreakdown.penalties.join(", ") : "none"));
      }
      break;
    }

    case "whyBoosted": {
      const cards = scrapeVideoData();
      const filtered = filterCards(cards);
      const scored = rerankCards(filtered);
      const idx = parseInt(arg) - 1;
      if (idx < 0 || idx >= scored.length) {
        console.log("[Rerank] Invalid index. Use rt.list() first.");
        break;
      }
      const card = scored[idx];
      console.log("[Rerank] Score breakdown for card " + (idx+1) + ":");
      console.log("  Title: " + card.data.title);
      console.log("  Score: " + card.score);
      if (card.scoreBreakdown) {
        console.log("  Keyword boosts: " + (card.scoreBreakdown.keywordBoosts.length > 0 ? card.scoreBreakdown.keywordBoosts.join(", ") : "none"));
        console.log("  Channel boost: " + card.scoreBreakdown.channelBoost);
        console.log("  Penalties: " + (card.scoreBreakdown.penalties.length > 0 ? card.scoreBreakdown.penalties.join(", ") : "none"));
      }
      break;
    }

    case "help": {
      console.log(`
[Rerank] Test Commands:
  rt.shuffle()           - Randomly shuffle videos
  rt.reverse()           - Reverse current order
  rt.boostChannel(name)  - Boost videos from a channel
  rt.boostKeyword(word)  - Boost videos with keyword in title
  rt.hideKeyword(word)   - Hide videos with keyword in title
  rt.reset()             - Reset to original order
  rt.list()              - List all videos with IDs
  rt.run()               - Re-run the pipeline
  rt.status()            - Show current status
  rt.stopLoading()       - Stop YouTube from loading more videos
  rt.resumeLoading()     - Resume YouTube loading (clears state)
  rt.enable()            - Re-enable and clear all state
  rt.scores()            - Show score breakdown for all videos
  rt.whyHidden(index)    - Explain why a video is hidden
  rt.whyBoosted(index)   - Show score breakdown for a video
  rt.help()              - Show this help
`);
      break;
    }

    default:
      console.log("[Rerank] Unknown command: " + command);
  }
});

console.log("[Rerank] Ready. Paste this for test commands: var rt={shuffle:()=>window.postMessage({type:'RERANK_TEST',command:'shuffle'},'*'),reverse:()=>window.postMessage({type:'RERANK_TEST',command:'reverse'},'*'),boostChannel:a=>window.postMessage({type:'RERANK_TEST',command:'boostChannel',arg:a},'*'),boostKeyword:a=>window.postMessage({type:'RERANK_TEST',command:'boostKeyword',arg:a},'*'),hideKeyword:a=>window.postMessage({type:'RERANK_TEST',command:'hideKeyword',arg:a},'*'),reset:()=>window.postMessage({type:'RERANK_TEST',command:'reset'},'*'),list:()=>window.postMessage({type:'RERANK_TEST',command:'list'},'*'),run:()=>window.postMessage({type:'RERANK_TEST',command:'run'},'*'),status:()=>window.postMessage({type:'RERANK_TEST',command:'status'},'*'),stopLoading:()=>window.postMessage({type:'RERANK_TEST',command:'stopLoading'},'*'),resumeLoading:()=>window.postMessage({type:'RERANK_TEST',command:'resumeLoading'},'*'),enable:()=>window.postMessage({type:'RERANK_TEST',command:'enable'},'*'),scores:()=>window.postMessage({type:'RERANK_TEST',command:'scores'},'*'),whyHidden:a=>window.postMessage({type:'RERANK_TEST',command:'whyHidden',arg:a},'*'),whyBoosted:a=>window.postMessage({type:'RERANK_TEST',command:'whyBoosted',arg:a},'*'),help:()=>window.postMessage({type:'RERANK_TEST',command:'help'},'*')}; rt.help()");
