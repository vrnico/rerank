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
let forceReprocess = false;  // Set true when mode/settings change to bypass cache
let currentUrl = location.href;  // Track URL for SPA navigation detection
let pendingReprocess = false;
let ignoreNextMutations = false;  // Prevent observer from firing during our own DOM reordering

console.log("[Rerank] Ready. DEBUG=" + DEBUG + ", MAX_CARDS=" + MAX_CARDS + ", STOP_LOADING_AFTER_MAX=" + STOP_LOADING_AFTER_MAX);

// ============================================================
// LOADING INDICATOR - Shows when extension is processing
// ============================================================

function showLoadingIndicator() {
  let indicator = document.getElementById("rerank-loading");
  if (!indicator) {
    indicator = document.createElement("div");
    indicator.id = "rerank-loading";
    indicator.innerHTML = '<span class="rerank-loading-dot"></span> Reranking feed...';
    indicator.style.cssText = "position:fixed;bottom:16px;right:16px;background:rgba(26,26,46,0.92);color:#4caf50;padding:8px 18px;border-radius:20px;font-size:13px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;z-index:99999;pointer-events:none;display:flex;align-items:center;gap:8px;box-shadow:0 2px 12px rgba(0,0,0,0.4);backdrop-filter:blur(6px);transition:opacity 0.3s ease;";
    document.body.appendChild(indicator);
  }
  indicator.style.opacity = "1";
  indicator.style.display = "flex";
}

function hideLoadingIndicator() {
  const indicator = document.getElementById("rerank-loading");
  if (indicator) {
    indicator.style.opacity = "0";
    setTimeout(() => { if (indicator) indicator.style.display = "none"; }, 300);
  }
}

function showDoneIndicator(hiddenCount, boostedCount) {
  let indicator = document.getElementById("rerank-loading");
  if (!indicator) {
    indicator = document.createElement("div");
    indicator.id = "rerank-loading";
    indicator.style.cssText = "position:fixed;bottom:16px;right:16px;background:rgba(26,26,46,0.92);color:#4caf50;padding:8px 18px;border-radius:20px;font-size:13px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;z-index:99999;pointer-events:none;display:flex;align-items:center;gap:8px;box-shadow:0 2px 12px rgba(0,0,0,0.4);backdrop-filter:blur(6px);transition:opacity 0.3s ease;";
    document.body.appendChild(indicator);
  }
  indicator.innerHTML = "&#10003; Reranked! " + boostedCount + " boosted" + (hiddenCount > 0 ? ", " + hiddenCount + " hidden" : "");
  indicator.style.color = "#4caf50";
  indicator.style.opacity = "1";
  indicator.style.display = "flex";
  setTimeout(() => {
    hideLoadingIndicator();
  }, 2500);
}

// ============================================================
// SELECTORS — Verified against live YouTube DOM (Feb 2026)
//
// YouTube uses TWO different card systems:
// 1. Legacy renderers: ytd-rich-item-renderer, ytd-video-renderer
//    (homepage feed, search results)
// 2. Modern lockups: yt-lockup-view-model
//    (watch page sidebar, some search results, shelves)
//
// We handle both with separate extraction paths.
// ============================================================

const VIDEO_CARD_SELECTORS = [
  // Legacy renderers (homepage + search)
  "ytd-rich-item-renderer",
  "ytd-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-reel-item-renderer",
  // Modern lockup (sidebar + shelves) — but NOT ads
  "yt-lockup-view-model"
].join(", ");

// ============================================================
// EXTRACTION FUNCTIONS
// Each function tries multiple selector strategies to handle
// both legacy renderers and modern lockup view models.
// ============================================================

function isAdCard(cardElement) {
  // Modern lockup ads contain feed-ad-metadata-view-model or ad-badge
  if (cardElement.querySelector("feed-ad-metadata-view-model")) return true;
  if (cardElement.querySelector("ad-badge-view-model")) return true;
  // Legacy ads have ytd-promoted-sparkles-web-renderer or similar
  if (cardElement.querySelector("[class*='promoted'], [class*='sparkles']")) return true;
  // Check for "Sponsored" text in badge
  const badges = cardElement.querySelectorAll("badge-shape");
  for (const badge of badges) {
    if (badge.textContent && badge.textContent.trim().toLowerCase() === "sponsored") return true;
  }
  return false;
}

function extractTitleEl(cardElement) {
  const selectors = [
    // Legacy: ytd-video-renderer, ytd-rich-item-renderer
    "#video-title",
    "a#video-title yt-formatted-string",
    "#movie-title",
    // Modern lockup: yt-lockup-view-model
    "a.yt-lockup-metadata-view-model__title",
    ".yt-lockup-metadata-view-model__title .yt-core-attributed-string",
    "h3.yt-lockup-metadata-view-model__heading-reset a",
    // Shorts
    ".ShortsLockupViewModelHostMetadataTitle .yt-core-attributed-string",
    // Fallbacks
    "h3 a",
    ".title"
  ];
  for (const selector of selectors) {
    const el = cardElement.querySelector(selector);
    if (el && el.textContent && el.textContent.trim().length > 0) return el;
  }
  return null;
}

function extractChannelName(cardElement) {
  const selectors = [
    // Modern lockup: first metadata row is the channel name
    "yt-content-metadata-view-model .yt-content-metadata-view-model__metadata-row:first-child .yt-core-attributed-string",
    "yt-lockup-metadata-view-model .yt-content-metadata-view-model__metadata-row:first-child span",
    // Legacy: ytd-video-renderer / ytd-rich-item-renderer
    "ytd-channel-name yt-formatted-string#text",
    "ytd-channel-name #text",
    "ytd-channel-name yt-formatted-string",
    "#channel-name yt-formatted-string",
    // Legacy meta block
    "ytd-video-meta-block ytd-channel-name a",
    "yt-formatted-string.ytd-channel-name",
    // Fallback: the channel-name container itself
    "#channel-name",
    "ytd-channel-name"
  ];
  for (const selector of selectors) {
    const el = cardElement.querySelector(selector);
    if (el) {
      // textContent works even when innerText/text don't (custom elements)
      const text = (el.textContent || "").trim();
      if (text.length > 0 && text.length < 100) return text;
    }
  }
  return null;
}

function extractVideoLink(cardElement) {
  const selectors = [
    // Legacy
    "a#thumbnail[href*='watch']",
    "a#video-title[href*='watch']",
    "a#thumbnail[href*='shorts']",
    // Modern lockup
    "a.yt-lockup-view-model__content-image[href*='watch']",
    "a.yt-lockup-view-model__content-image[href*='shorts']",
    "a.yt-lockup-metadata-view-model__title[href*='watch']",
    // Generic fallbacks
    "a[href*='watch?v=']",
    "a[href*='/shorts/']"
  ];
  for (const selector of selectors) {
    const link = cardElement.querySelector(selector);
    if (link && link.href) {
      // Skip google ad redirect URLs
      if (link.href.includes("googleadservices.com")) continue;
      return link;
    }
  }
  return null;
}

function extractVideoId(cardElement, linkEl) {
  // First try: extract from link href (most reliable, always a video ID)
  if (linkEl && linkEl.href) {
    const url = linkEl.href;
    const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (watchMatch) return watchMatch[1];
    const shortsMatch = url.match(/\/shorts\/([a-zA-Z0-9_-]{11})/);
    if (shortsMatch) return shortsMatch[1];
  }

  // Second try: content-id class on modern lockup (may be playlist ID, but better than nothing)
  const innerDiv = cardElement.querySelector("div[class*='content-id-']");
  if (innerDiv) {
    const match = innerDiv.className.match(/content-id-([a-zA-Z0-9_-]{11})/);
    if (match) return match[1];
  }

  // Third try: any watch link inside the card
  const anyLink = cardElement.querySelector("a[href*='watch?v=']");
  if (anyLink) {
    const m = anyLink.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }

  return null;
}

function extractThumbnailImg(cardElement) {
  const selectors = [
    // Legacy
    "ytd-thumbnail:not([hidden]) img[src]",
    "yt-img-shadow img[src]",
    // Modern lockup
    "yt-thumbnail-view-model img[src]",
    ".ytThumbnailViewModelImage img[src]",
    // Generic
    "img[src*='ytimg.com']",
    "img[src*='i.ytimg']"
  ];
  for (const selector of selectors) {
    const img = cardElement.querySelector(selector);
    if (img && img.src && img.src.startsWith("http")) return img;
  }
  return null;
}

function extractThumbnailContainer(cardElement) {
  const selectors = [
    "ytd-thumbnail",
    "yt-thumbnail-view-model",
    ".ytThumbnailViewModelImage"
  ];
  for (const selector of selectors) {
    const container = cardElement.querySelector(selector);
    if (container) return container;
  }
  return null;
}

function extractChannelLogo(cardElement) {
  const selectors = [
    // Legacy
    "#channel-thumbnail img[src]",
    "ytd-channel-avatar img[src]",
    // Modern lockup — avatar inside metadata
    "yt-lockup-metadata-view-model .yt-spec-avatar-shape img[src]",
    "yt-decorated-avatar-view-model img[src]",
    "yt-avatar-shape img[src]",
    // Generic
    "a.yt-simple-endpoint img[src]"
  ];
  for (const selector of selectors) {
    const img = cardElement.querySelector(selector);
    if (img && img.src && img.src.startsWith("http")) return img;
  }
  return null;
}

function extractViewCount(cardElement) {
  const selectors = [
    // Legacy
    "#metadata-line span.inline-metadata-item",
    "ytd-video-meta-block #metadata-line",
    "#metadata-line",
    // Modern lockup — second metadata row often has view count
    "yt-content-metadata-view-model .yt-content-metadata-view-model__metadata-row:nth-child(2) span"
  ];
  for (const selector of selectors) {
    const el = cardElement.querySelector(selector);
    if (el) {
      const text = el.textContent;
      const viewMatch = text.match(/(\d[\d,.]*\s*(views?|watching))/i);
      if (viewMatch) return viewMatch[0];
    }
  }
  return null;
}

function extractDescription(cardElement) {
  const descSelectors = [
    // Legacy search results often show description snippets
    "#description-text",
    "yt-formatted-string.metadata-snippet-text",
    ".metadata-snippet-text",
    ".metadata-snippet-container yt-formatted-string",
    // Modern lockup — description text in metadata
    ".yt-lockup-metadata-view-model__text-container",
    // Fallback: all metadata text
    "#metadata, #meta, ytd-video-meta-block",
    "yt-lockup-metadata-view-model"
  ];

  for (const selector of descSelectors) {
    const el = cardElement.querySelector(selector);
    if (el && el.textContent && el.textContent.trim().length > 10) {
      return el.textContent.trim();
    }
  }

  return "";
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
  let adsSkipped = 0;
  const videoElements = document.querySelectorAll(VIDEO_CARD_SELECTORS);

  videoElements.forEach((element) => {
    if (cards.length >= MAX_CARDS) return;

    // Skip ad cards (sponsored content)
    if (isAdCard(element)) {
      adsSkipped++;
      return;
    }

    const titleEl = extractTitleEl(element);
    if (!titleEl) return;

    const thumbnailImg = extractThumbnailImg(element);
    const thumbnailContainer = extractThumbnailContainer(element);
    const channelName = extractChannelName(element);
    const channelLogo = extractChannelLogo(element);
    const linkEl = extractVideoLink(element);
    const videoId = extractVideoId(element, linkEl);
    const viewCount = extractViewCount(element);
    const description = extractDescription(element);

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
        viewCount: viewCount,
        description: description
      },
      visible: true,
      score: 0,
      originalIndex: cards.length
    });
  });

  log("Duplicates skipped:", duplicatesSkipped, "Ads skipped:", adsSkipped);
  console.log("[Rerank] Scraped " + cards.length + " video cards (skipped " + duplicatesSkipped + " dupes, " + adsSkipped + " ads)");

  return cards;
}

// ============================================================
// FIND CONTAINER
// Verified against real YouTube DOM (Feb 2026):
//   Homepage:  ytd-rich-grid-renderer > #contents > ytd-rich-item-renderer
//   Search:    ytd-item-section-renderer > #contents > ytd-video-renderer
//   Sidebar:   ytd-watch-next-secondary-results-renderer > #items > yt-lockup-view-model
//
// Strategy: walk UP from the card to find a known renderer,
// then return its #contents or #items child as the container.
// This ensures appendChild() moves cards within the correct
// layout container, not outside it.
// ============================================================

function findContainer(card) {
  let el = card.dom.card.parentElement;
  if (!el) return null;

  // Walk up max 6 levels to find a known YouTube container
  for (let i = 0; i < 6 && el; i++) {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";

    if (
      tag === "ytd-rich-grid-renderer" ||
      tag === "ytd-item-section-renderer" ||
      tag === "ytd-section-list-renderer" ||
      tag === "ytd-watch-next-secondary-results-renderer" ||
      tag === "ytd-grid-renderer" ||
      tag === "ytd-playlist-panel-renderer" ||
      tag === "ytd-shelf-renderer"
    ) {
      // Return the #contents or #items child (where cards actually live)
      const contents = el.querySelector(":scope > #contents, :scope > #items");
      return contents || el;
    }

    // Also check for id-based containers (e.g., div#items)
    const elId = el.id;
    if (elId === "items" || elId === "contents") {
      // Verify this container actually has video cards as children
      const childCount = el.children.length;
      if (childCount >= 2) return el;
    }

    el = el.parentElement;
  }

  // Fallback: direct parent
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

    // Only EXPLICIT block rules hide videos
    const matchedChannel = BLOCK_RULES.blockedChannels.find((ch) =>
      ch && channelLower.includes(ch.toLowerCase())
    );
    const matchedKeyword = BLOCK_RULES.blockedKeywords.find((kw) =>
      kw && titleLower.includes(kw.toLowerCase())
    );

    // Detect patterns for scoring (but don't hide based on them)
    card.patterns = detectPatterns(card.data.title);

    if (matchedChannel) {
      card.visible = false;
      card.hiddenReason = "Blocked channel: " + matchedChannel;
    } else if (matchedKeyword) {
      card.visible = false;
      card.hiddenReason = "Blocked keyword: " + matchedKeyword;
    } else {
      card.visible = true;
    }
    return card;
  });
}

// ============================================================
// STEP 3: RERANKER
// Score videos and SORT them. Matching content floats to top,
// non-matching sinks to bottom. ONLY explicitly blocked content
// gets hidden — we RERANK, we don't hide the whole feed.
// ============================================================

const BOOST_RULES = {
  boostedKeywords: [],
  boostedChannels: []
};

function rerankCards(cards) {
  return cards
    .map((card) => {
      if (!card.visible) return card; // already blocked by filterCards

      let score = 0;
      const titleLower = card.data.title.toLowerCase();
      const channelLower = card.data.channelName.toLowerCase();
      const searchText = (titleLower + " " + (card.data.description || "").toLowerCase() + " " + channelLower);

      const keywordBoosts = [];
      const penalties = [];

      // Boost matching keywords
      BOOST_RULES.boostedKeywords.forEach((kw) => {
        const kwLower = kw.toLowerCase();
        if (searchText.includes(kwLower)) {
          if (titleLower.includes(kwLower)) {
            score += 15;
            keywordBoosts.push(kw + " (title +15)");
          } else {
            score += 8;
            keywordBoosts.push(kw + " (desc +8)");
          }
        }
      });

      // Boost matching channels
      BOOST_RULES.boostedChannels.forEach((ch) => {
        if (channelLower.includes(ch.toLowerCase())) {
          score += 25;
          keywordBoosts.push(ch + " (channel +25)");
        }
      });

      // Pattern penalties (clickbait detection)
      const patterns = card.patterns || detectPatterns(card.data.title);
      patterns.forEach((pattern) => {
        if (pattern === "ALL_CAPS") {
          score -= 10;
          penalties.push("ALL_CAPS (-10)");
        } else if (pattern === "EXCESSIVE_PUNCTUATION") {
          score -= 5;
          penalties.push("EXCESSIVE_PUNCTUATION (-5)");
        } else if (pattern.startsWith("CLICKBAIT:")) {
          score -= 5;
          penalties.push(pattern + " (-5)");
        }
      });

      card.score = score;
      card.scoreBreakdown = {
        keywordBoosts: keywordBoosts,
        penalties: penalties,
        total: score
      };

      return card;
    })
    // Sort: highest scores first, then by original position
    .sort((a, b) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.originalIndex - b.originalIndex;
    });
}

// ============================================================
// SCORE BADGE - Visual overlay showing score + reasons on each card
// ============================================================

function addScoreBadge(card) {
  // Remove existing badge from anywhere inside the card
  const existing = card.dom.card.querySelector(".rerank-score-badge");
  if (existing) existing.remove();

  // Only show badges when there's something to show
  if (card.score === 0 && (!card.scoreBreakdown || card.scoreBreakdown.keywordBoosts.length === 0)) return;

  const badge = document.createElement("div");
  badge.className = "rerank-score-badge";

  const scoreColor = card.score > 0 ? "#4caf50" : card.score < 0 ? "#e53935" : "#888";
  const sign = card.score > 0 ? "+" : "";

  let reasonText = "";
  if (card.scoreBreakdown) {
    const reasons = [];
    if (card.scoreBreakdown.keywordBoosts.length > 0) {
      reasons.push(card.scoreBreakdown.keywordBoosts.slice(0, 3).join(", "));
    }
    if (card.scoreBreakdown.penalties.length > 0) {
      reasons.push(card.scoreBreakdown.penalties.slice(0, 2).join(", "));
    }
    reasonText = reasons.join(" | ");
  }

  badge.innerHTML = '<span style="color:' + scoreColor + ';font-weight:bold;font-size:14px;">' + sign + card.score + '</span>' +
    (reasonText ? '<span style="color:#ccc;font-size:10px;margin-left:6px;">' + reasonText + '</span>' : '');

  // Place badge inside the thumbnail container for maximum visibility.
  // YouTube's own duration badges live there, so this position is never clipped.
  // Fall back to #dismissible (inner card wrapper), then the card itself.
  const target = card.dom.thumbnailContainer
    || card.dom.card.querySelector("#dismissible")
    || card.dom.card;

  // Force positioning context and prevent overflow clipping
  target.style.setProperty("position", "relative", "important");
  target.style.setProperty("overflow", "visible", "important");

  // The border color indicates score polarity at a glance
  badge.style.cssText = "position:absolute !important;bottom:4px !important;left:4px !important;background:rgba(0,0,0,0.92) !important;color:white !important;padding:4px 10px !important;border-radius:6px !important;z-index:2147483647 !important;font-family:-apple-system,sans-serif !important;font-size:11px !important;max-width:90% !important;white-space:nowrap !important;text-overflow:ellipsis !important;pointer-events:none !important;border:1px solid " + scoreColor + " !important;box-shadow:0 2px 8px rgba(0,0,0,0.5) !important;";

  target.appendChild(badge);
}

// ============================================================
// STEP 4: REORDER VIDEOS
// Move DOM nodes to reflect the new order
// ============================================================

function reorderVideos(cards) {
  if (cards.length === 0) return;

  // Prevent observer from re-triggering pipeline during our DOM manipulation
  ignoreNextMutations = true;

  // Group cards by their actual DOM parent element (not string keys)
  // This ensures cards in different containers are reordered independently
  const containerGroups = new Map();

  cards.forEach((card) => {
    const container = findContainer(card);
    if (!container) return;

    if (!containerGroups.has(container)) {
      containerGroups.set(container, []);
    }
    containerGroups.get(container).push(card);
  });

  containerGroups.forEach((groupCards, container) => {
    const visibleCards = groupCards.filter((c) => c.visible);
    const hiddenCards = groupCards.filter((c) => !c.visible);

    visibleCards.forEach((card) => {
      card.dom.card.classList.remove("rerank-hidden");
      card.dom.card.classList.remove("rerank-penalized");
      if (card.score > 0) {
        card.dom.card.classList.add("rerank-boosted");
      } else {
        card.dom.card.classList.remove("rerank-boosted");
      }
      if (card.score < 0) {
        card.dom.card.classList.add("rerank-penalized");
      }
      // Add or update score badge overlay
      addScoreBadge(card);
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

  // Re-enable observer after a short delay to let browser process all DOM mutations
  setTimeout(() => { ignoreNextMutations = false; }, 150);

  const hiddenCards2 = cards.filter((c) => !c.visible);
  const hiddenCount = hiddenCards2.length;
  const boostedCount = cards.filter((c) => c.visible && c.score > 0).length;
  const hiddenTitles = hiddenCards2.map(c => {
    const reason = c.hiddenReason || (c.patterns && c.patterns.length > 0 ? c.patterns[0] : "blocked keyword");
    return c.data.title + " [" + reason + "]";
  }).slice(0, 20);

  try {
    chrome.storage.local.set({
      hiddenCount: hiddenCount,
      boostedCount: boostedCount,
      hiddenTitles: hiddenTitles
    });
    chrome.runtime.sendMessage({
      type: 'updateBadge',
      hiddenCount: hiddenCount
    });
  } catch (e) {
    // Extension context may be invalidated after reload
  }

  // Always log results (not behind DEBUG flag) so users can see it working
  console.log("[Rerank] Reordered " + cards.length + " videos: " + hiddenCount + " hidden, " + boostedCount + " boosted");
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
  isProcessing = true;  // Set EARLY to prevent duplicate async callbacks

  try {
    chrome.storage.local.get(["enabled", "activeMode", "effectiveBlockedKeywords", "effectiveBoostedKeywords", "effectiveBlockedChannels", "effectiveBoostedChannels", "blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels"], (result) => {
    if (chrome.runtime.lastError) {
      console.log("[Rerank] Extension context lost — reload the page");
      isProcessing = false;
      return;
    }
    if (result.enabled === false) {
      log("Extension is disabled");
      document.documentElement.classList.remove("rerank-active");
      document.querySelectorAll(".rerank-hidden, .rerank-boosted, .rerank-penalized").forEach((el) => {
        el.classList.remove("rerank-hidden", "rerank-boosted", "rerank-penalized");
      });
      document.querySelectorAll(".rerank-score-badge").forEach(el => el.remove());
      try {
        chrome.runtime.sendMessage({ type: 'extensionDisabled' });
      } catch (e) {}
      processedVideoIds.clear();
      hideLoadingIndicator();
      isProcessing = false;
      return;
    }

    // Apply settings: use effective (mode-merged) keywords if available, else fallback to custom/defaults
    const mode = result.activeMode || "off";
    if (mode === "off") {
      // Off mode: strip all rerank visuals and restore everything
      BLOCK_RULES.blockedKeywords = [];
      BLOCK_RULES.blockedChannels = [];
      BOOST_RULES.boostedKeywords = [];
      BOOST_RULES.boostedChannels = [];
      document.documentElement.classList.remove("rerank-active");
      document.querySelectorAll(".rerank-hidden, .rerank-boosted, .rerank-penalized").forEach(el => {
        el.classList.remove("rerank-hidden", "rerank-boosted", "rerank-penalized");
      });
      document.querySelectorAll(".rerank-score-badge").forEach(el => el.remove());
      chrome.storage.local.set({ hiddenCount: 0, boostedCount: 0, hiddenTitles: [] });
      try { chrome.runtime.sendMessage({ type: 'updateBadge', hiddenCount: 0 }); } catch (e) {}
      processedVideoIds.clear();
      forceReprocess = false;
      isProcessing = false;
      hideLoadingIndicator();
      log("Off mode - cleared all visuals");
      return;
    } else {
      BLOCK_RULES.blockedKeywords = result.effectiveBlockedKeywords || result.blockedKeywords || DEFAULT_BLOCKED_KEYWORDS;
      BLOCK_RULES.blockedChannels = result.effectiveBlockedChannels || result.blockedChannels || DEFAULT_BLOCKED_CHANNELS;
      BOOST_RULES.boostedKeywords = result.effectiveBoostedKeywords || result.boostedKeywords || DEFAULT_BOOSTED_KEYWORDS;
      BOOST_RULES.boostedChannels = result.effectiveBoostedChannels || result.boostedChannels || DEFAULT_BOOSTED_CHANNELS;
    }

    document.documentElement.classList.add("rerank-active");

    log("Running pipeline... mode=" + mode + " boostKW=" + BOOST_RULES.boostedKeywords.length + " blockKW=" + BLOCK_RULES.blockedKeywords.length);

    const videoData = scrapeVideoData();

    if (videoData.length === 0) {
      isProcessing = false;
      forceReprocess = false;
      hideLoadingIndicator();
      return;
    }

    // On force reprocess (mode/settings change), clear all stale visual classes first
    if (forceReprocess) {
      document.querySelectorAll(".rerank-hidden, .rerank-boosted, .rerank-penalized").forEach(el => {
        el.classList.remove("rerank-hidden", "rerank-boosted", "rerank-penalized");
      });
      document.querySelectorAll(".rerank-score-badge").forEach(el => el.remove());
      log("Cleared stale visuals for reprocess");
    }

    // Check if we have any NEW videos (skip if force reprocess is set)
    if (!forceReprocess) {
      let hasNewVideos = false;
      videoData.forEach(card => {
        if (card.data.videoId && !processedVideoIds.has(card.data.videoId)) {
          hasNewVideos = true;
        }
      });

      if (!hasNewVideos && processedVideoIds.size > 0) {
        log("No new videos and no mode change, skipping");
        isProcessing = false;
        hideLoadingIndicator();
        return;
      }
    }

    // Only show loading indicator after confirming there IS work to do
    showLoadingIndicator();
    forceReprocess = false;

    // Track all seen video IDs
    videoData.forEach(card => {
      if (card.data.videoId) processedVideoIds.add(card.data.videoId);
    });

    // Remove old score badges before re-rendering
    document.querySelectorAll(".rerank-score-badge").forEach(el => el.remove());

    debugLogCards(videoData);

    const filtered = filterCards(videoData);
    const reranked = rerankCards(filtered);
    reorderVideos(reranked);

    const finalHidden = reranked.filter(c => !c.visible).length;
    const finalBoosted = reranked.filter(c => c.visible && c.score > 0).length;
    const finalPenalized = reranked.filter(c => c.visible && c.score < 0).length;

    // Always log a summary with top scores so we can verify it's working
    console.log("[Rerank] Done: " + reranked.length + " cards | " + finalBoosted + " boosted, " + finalPenalized + " penalized, " + finalHidden + " hidden");
    if (finalBoosted > 0) {
      const topBoosted = reranked.filter(c => c.score > 0).slice(0, 3).map(c => "  +" + c.score + " " + c.data.title.slice(0, 50));
      console.log("[Rerank] Top boosted:\n" + topBoosted.join("\n"));
    }

    showDoneIndicator(finalHidden, finalBoosted);
    isProcessing = false;

    // If a mode/settings change happened while we were processing, re-run immediately
    if (pendingReprocess) {
      pendingReprocess = false;
      log("Processing pending reprocess from mode/settings change...");
      forceReprocess = true;
      processedVideoIds.clear();
      runPipeline();
      return;
    }

    // If we've reached MAX_CARDS and STOP_LOADING_AFTER_MAX is enabled, stop YouTube
    if (STOP_LOADING_AFTER_MAX && processedVideoIds.size >= MAX_CARDS && !loadingStopped) {
      stopYouTubeLoading();
    }
  });
  } catch (e) {
    console.log("[Rerank] Extension context invalidated — please reload the page");
    isProcessing = false;
  }
}

// ============================================================
// STOP YOUTUBE LOADING
// Prevents YouTube from loading more videos via infinite scroll
// ============================================================

function stopYouTubeLoading() {
  if (loadingStopped) return;
  loadingStopped = true;

  log("Stopping YouTube from loading more videos...");

  // NOTE: We do NOT disconnect the mutation observer here anymore.
  // The observer needs to stay alive to detect YouTube SPA navigation
  // and new content loads. Instead we just remove the sentinel elements
  // that trigger infinite scroll.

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

  // Scroll to trigger YouTube's lazy loading
  window.scrollBy(0, 100);
  window.scrollBy(0, -100);

  console.log("[Rerank] YouTube loading resumed. Scrolling may load more videos.");
}

let debounceTimer = null;

const observer = new MutationObserver(function() {
  if (ignoreNextMutations) return;  // Skip mutations caused by our own DOM reordering
  clearTimeout(debounceTimer);
  // Shorter debounce for faster responsiveness; YouTube loads cards in batches
  debounceTimer = setTimeout(runPipeline, 800);
});

function startObserver() {
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
}

startObserver();
runPipeline();

// ============================================================
// YOUTUBE SPA NAVIGATION DETECTION
// YouTube is a single-page app — clicking links doesn't reload
// the page. We must detect navigation and fully reset state.
// ============================================================

function handleNavigation() {
  const newUrl = location.href;
  if (newUrl === currentUrl) return;

  console.log("[Rerank] Navigation detected: " + currentUrl + " → " + newUrl);
  currentUrl = newUrl;

  // Full state reset
  isProcessing = false;
  ignoreNextMutations = false;
  processedVideoIds.clear();
  forceReprocess = true;
  loadingStopped = false;
  window.rerankLoadingStopped = false;

  // Reconnect observer (may have been disconnected by stopYouTubeLoading)
  observer.disconnect();
  startObserver();

  // Clear all stale visuals from previous page
  document.querySelectorAll(".rerank-hidden, .rerank-boosted, .rerank-penalized").forEach(el => {
    el.classList.remove("rerank-hidden", "rerank-boosted", "rerank-penalized");
  });
  document.querySelectorAll(".rerank-score-badge").forEach(el => el.remove());

  // Run pipeline after a short delay to let YouTube render the new page
  showLoadingIndicator();
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runPipeline, 800);

  // YouTube often loads content in waves — run again after longer delay
  setTimeout(() => {
    if (processedVideoIds.size === 0 && location.href === currentUrl) {
      console.log("[Rerank] No videos found yet after navigation, retrying...");
      isProcessing = false;  // Force unlock in case previous run got stuck
      forceReprocess = true;
      runPipeline();
    }
  }, 3000);

  // Third attempt for very slow page loads
  setTimeout(() => {
    if (processedVideoIds.size === 0 && location.href === currentUrl) {
      console.log("[Rerank] Still no videos, final retry...");
      isProcessing = false;
      forceReprocess = true;
      runPipeline();
    }
  }, 6000);
}

// YouTube fires yt-navigate-finish when SPA navigation completes
document.addEventListener("yt-navigate-finish", handleNavigation);

// Also handle yt-page-data-updated for dynamic content updates
document.addEventListener("yt-page-data-updated", () => {
  log("yt-page-data-updated fired");
  // Check if URL changed (some updates are same-page)
  if (location.href !== currentUrl) {
    handleNavigation();
  } else {
    // Same page but new data — force reprocess existing content
    forceReprocess = true;
    processedVideoIds.clear();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runPipeline, 500);
  }
});

// Fallback: poll for URL changes (catches edge cases other events miss)
setInterval(() => {
  if (location.href !== currentUrl) {
    handleNavigation();
  }
}, 2000);

// ============================================================
// SETTINGS CHANGE LISTENER - Re-run pipeline when user saves new settings
// ============================================================

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  // Only react to filter/mode keys — ignore stats keys like hiddenCount, boostedCount, hiddenTitles
  const filterKeys = [
    "blockedKeywords", "boostedKeywords", "blockedChannels", "boostedChannels",
    "effectiveBlockedKeywords", "effectiveBoostedKeywords", "effectiveBlockedChannels", "effectiveBoostedChannels",
    "activeMode", "enabled"
  ];
  const hasFilterChange = filterKeys.some(key => key in changes);
  if (!hasFilterChange) return;

  log("Settings/mode changed, forcing full reprocess...");
  processedVideoIds.clear();
  forceReprocess = true;

  if (isProcessing) {
    // Pipeline is currently running — flag it so we retry after it finishes
    pendingReprocess = true;
    log("Pipeline busy, queued reprocess for when it finishes");
  } else {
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
