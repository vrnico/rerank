"""
Rerank Everything - Selenium Extension Test Suite
==================================================

Tests the Chrome extension on live YouTube pages to verify:
1. Extension loads and registers properly
2. Content script runs on YouTube search pages
3. Mode activation triggers scoring/reranking
4. Card scraping via the testing interface works
5. SPA navigation detection works

NOTE ON HEADLESS MODE:
  Chrome's --headless=new mode does NOT support loading unpacked extensions.
  If you see "Failed to load extension" errors, the test will catch this and
  advise running without --headless. Set the environment variable
  RERANK_HEADLESS=0 to run headful (requires a display or Xvfb).

  To run headful on WSL/Linux without a display:
    xvfb-run python test_extension.py

Usage:
    python test_extension.py
    RERANK_HEADLESS=0 python test_extension.py        # Force headful mode
    RERANK_HEADLESS=0 xvfb-run python test_extension.py  # Headful with virtual display
"""

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.common.exceptions import WebDriverException, JavascriptException
import time
import os
import sys
import traceback


# ============================================================
# CONFIGURATION
# ============================================================

EXTENSION_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "extension"))
SEARCH_URL = "https://www.youtube.com/results?search_query=python+tutorial"
WATCH_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"  # Fallback for navigation test

# Control headless mode via environment variable (default: try headless first)
USE_HEADLESS = os.environ.get("RERANK_HEADLESS", "1") == "1"


# ============================================================
# TEST RESULTS TRACKING
# ============================================================

class TestResults:
    def __init__(self):
        self.passed = 0
        self.failed = 0
        self.skipped = 0
        self.details = []

    def record(self, test_name, passed, message=""):
        status = "PASS" if passed else "FAIL"
        if passed:
            self.passed += 1
        else:
            self.failed += 1
        self.details.append((status, test_name, message))
        icon = "[PASS]" if passed else "[FAIL]"
        print(f"  {icon} {test_name}")
        if message:
            print(f"         {message}")

    def skip(self, test_name, reason=""):
        self.skipped += 1
        self.details.append(("SKIP", test_name, reason))
        print(f"  [SKIP] {test_name}")
        if reason:
            print(f"         {reason}")

    def summary(self):
        total = self.passed + self.failed + self.skipped
        print("\n" + "=" * 60)
        print(f"TEST SUMMARY: {self.passed} passed, {self.failed} failed, {self.skipped} skipped (out of {total})")
        print("=" * 60)
        for status, name, msg in self.details:
            line = f"  [{status}] {name}"
            if msg:
                line += f" -- {msg}"
            print(line)
        print("=" * 60)
        return self.failed == 0


results = TestResults()


# ============================================================
# DRIVER SETUP
# ============================================================

def setup_driver(headless=True):
    """
    Create a Chrome WebDriver with the Rerank extension loaded.

    Args:
        headless: If True, try --headless=new. Note that headless Chrome
                  may not support extension loading. If it fails, the caller
                  should retry with headless=False.
    """
    ext_path = EXTENSION_DIR
    if not os.path.isdir(ext_path):
        raise FileNotFoundError(f"Extension directory not found: {ext_path}")
    if not os.path.isfile(os.path.join(ext_path, "manifest.json")):
        raise FileNotFoundError(f"manifest.json not found in: {ext_path}")

    print(f"Extension path: {ext_path}")
    print(f"Headless mode: {headless}")

    options = Options()

    if headless:
        # NOTE: --headless=new may not support --load-extension.
        # Chrome will silently fail to load the extension in headless mode.
        # If extension tests fail, re-run with RERANK_HEADLESS=0.
        options.add_argument("--headless=new")

    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--disable-gpu")
    options.add_argument("--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                         "AppleWebKit/537.36 (KHTML, like Gecko) "
                         "Chrome/144.0.0.0 Safari/537.36")

    # Load our extension
    options.add_argument(f"--disable-extensions-except={ext_path}")
    options.add_argument(f"--load-extension={ext_path}")

    # Additional stability flags
    options.add_argument("--disable-background-timer-throttling")
    options.add_argument("--disable-renderer-backgrounding")
    options.add_argument("--disable-backgrounding-occluded-windows")

    # Enable browser logging so we can capture console.log from the content script
    options.set_capability("goog:loggingPrefs", {"browser": "ALL"})

    options.binary_location = "/usr/bin/chromium-browser"
    service = Service(executable_path="/usr/bin/chromedriver")

    driver = webdriver.Chrome(service=service, options=options)
    driver.set_page_load_timeout(30)
    return driver


# ============================================================
# HELPER FUNCTIONS
# ============================================================

def get_console_logs(driver, filter_prefix=None):
    """
    Retrieve browser console logs. Optionally filter by prefix string.
    Returns list of log message strings.
    """
    try:
        logs = driver.get_log("browser")
        messages = [entry["message"] for entry in logs]
        if filter_prefix:
            messages = [m for m in messages if filter_prefix in m]
        return messages
    except Exception:
        return []


def inject_log_interceptor(driver):
    """
    Inject a console.log interceptor that captures [Rerank] messages
    into window.__rerankLogs so we can read them from Selenium.

    This must be called BEFORE the content script runs (or after navigation
    but before the pipeline finishes).
    """
    try:
        driver.execute_script("""
            if (!window.__rerankLogsInjected) {
                window.__rerankLogs = [];
                const origLog = console.log;
                console.log = function(...args) {
                    const msg = args.map(a => String(a)).join(' ');
                    if (msg.includes('[Rerank]')) {
                        window.__rerankLogs.push(msg);
                    }
                    origLog.apply(console, args);
                };
                window.__rerankLogsInjected = true;
            }
        """)
        return True
    except Exception as e:
        print(f"         Warning: Could not inject log interceptor: {e}")
        return False


def get_intercepted_logs(driver):
    """Read back the [Rerank] logs captured by our interceptor."""
    try:
        logs = driver.execute_script("return window.__rerankLogs || [];")
        return logs if logs else []
    except Exception:
        return []


def scroll_page(driver, pixels=800):
    """Scroll down the page by the given number of pixels."""
    driver.execute_script(f"window.scrollBy(0, {pixels});")


def wait_for_youtube_content(driver, timeout=10):
    """Wait until YouTube video cards or key elements are present."""
    try:
        WebDriverWait(driver, timeout).until(
            lambda d: d.execute_script(
                "return document.querySelectorAll("
                "'ytd-video-renderer, ytd-rich-item-renderer, yt-lockup-view-model'"
                ").length > 0;"
            )
        )
        return True
    except Exception:
        return False


# ============================================================
# TEST 1: Extension Loads
# ============================================================

def test_extension_loads(driver):
    """Verify the extension is installed and registered in Chrome."""
    print("\n--- Test 1: Extension Loads ---")

    # Method 1: Check chrome://extensions page
    try:
        driver.get("chrome://extensions")
        time.sleep(2)

        # The extensions page uses shadow DOM heavily. Try to find our extension.
        # We look for the extension name "Rerank Everything" in the page source or via JS.
        page_source = driver.page_source
        found_in_source = "Rerank Everything" in page_source

        # Also try using JS to query the shadow DOM
        found_via_js = False
        try:
            found_via_js = driver.execute_script("""
                // Try to find extension cards in the shadow DOM
                const manager = document.querySelector('extensions-manager');
                if (!manager || !manager.shadowRoot) return false;
                const itemList = manager.shadowRoot.querySelector('extensions-item-list');
                if (!itemList || !itemList.shadowRoot) return false;
                const items = itemList.shadowRoot.querySelectorAll('extensions-item');
                for (const item of items) {
                    if (item.shadowRoot) {
                        const name = item.shadowRoot.querySelector('#name');
                        if (name && name.textContent.includes('Rerank')) return true;
                    }
                }
                // Fallback: check all text content
                return document.body.innerText.includes('Rerank');
            """)
        except Exception:
            pass

        ext_found = found_in_source or found_via_js
        results.record(
            "Extension visible on chrome://extensions",
            ext_found,
            "Found in page source" if found_in_source else
            ("Found via shadow DOM" if found_via_js else "NOT found -- extension may not load in headless mode")
        )

        if not ext_found:
            print("         WARNING: Extension not detected. Headless Chrome may not support")
            print("         loading unpacked extensions. Try running with RERANK_HEADLESS=0")

    except Exception as e:
        results.record("Extension visible on chrome://extensions", False, f"Error: {e}")

    # Method 2: Navigate to YouTube and check for the content script's console output
    try:
        driver.get("https://www.youtube.com")
        time.sleep(3)

        # Check browser console logs for [Rerank] Ready message
        console_logs = get_console_logs(driver, "[Rerank]")
        has_ready_msg = any("Ready" in msg for msg in console_logs)

        results.record(
            "Content script loaded (console '[Rerank] Ready' message)",
            has_ready_msg,
            f"Found {len(console_logs)} [Rerank] log(s)" if console_logs else "No [Rerank] logs found"
        )

        if console_logs:
            for log_msg in console_logs[:5]:
                print(f"         Log: {log_msg[:120]}")

    except Exception as e:
        results.record("Content script loaded on YouTube", False, f"Error: {e}")

    return True


# ============================================================
# TEST 2: Search Page Test
# ============================================================

def test_search_page(driver):
    """Navigate to a YouTube search page and verify extension processes video cards."""
    print("\n--- Test 2: Search Page Test ---")

    try:
        # Inject log interceptor first (it will be overwritten by page load,
        # so we also inject after navigation)
        driver.get(SEARCH_URL)
        time.sleep(2)

        # Inject our log interceptor now that the page has loaded
        inject_log_interceptor(driver)

        # Wait for YouTube content to load
        print("  Waiting for YouTube content to load...")
        time.sleep(5)

        # Scroll down to trigger more content loading
        scroll_page(driver, 1000)
        time.sleep(2)
        scroll_page(driver, 500)
        time.sleep(2)

    except Exception as e:
        results.record("Navigate to search page", False, f"Error: {e}")
        return

    # Check 2a: Console logs for [Rerank] messages
    console_logs = get_console_logs(driver, "[Rerank]")
    intercepted_logs = get_intercepted_logs(driver)
    all_rerank_logs = console_logs + intercepted_logs

    results.record(
        "Console logs contain [Rerank] messages",
        len(all_rerank_logs) > 0,
        f"Browser logs: {len(console_logs)}, Intercepted: {len(intercepted_logs)}"
    )
    if all_rerank_logs:
        for msg in all_rerank_logs[:8]:
            print(f"         Log: {str(msg)[:120]}")

    # Check 2b: Video cards found on the page
    try:
        card_count = driver.execute_script("""
            return document.querySelectorAll(
                "ytd-video-renderer, ytd-rich-item-renderer, yt-lockup-view-model"
            ).length;
        """)
        results.record(
            "Video cards found on search page",
            card_count > 0,
            f"Found {card_count} video cards"
        )
    except Exception as e:
        results.record("Video cards found on search page", False, f"Error: {e}")
        card_count = 0

    # Check 2c: Rerank CSS classes applied
    try:
        boosted_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-boosted').length;"
        )
        penalized_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-penalized').length;"
        )
        hidden_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-hidden').length;"
        )
        any_classes = boosted_count + penalized_count + hidden_count

        results.record(
            "Rerank CSS classes applied to cards",
            any_classes > 0,
            f"Boosted: {boosted_count}, Penalized: {penalized_count}, Hidden: {hidden_count}"
        )
    except Exception as e:
        results.record("Rerank CSS classes applied to cards", False, f"Error: {e}")

    # Check 2d: Score badges
    try:
        badge_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-score-badge').length;"
        )
        results.record(
            "Score badges (.rerank-score-badge) rendered",
            badge_count > 0,
            f"Found {badge_count} score badge(s)"
        )
    except Exception as e:
        results.record("Score badges rendered", False, f"Error: {e}")

    # Check 2e: Loading indicator existed at some point (it auto-hides after 2s)
    try:
        loading_indicator = driver.execute_script("""
            const el = document.getElementById('rerank-loading');
            if (!el) return 'not_found';
            return el.style.display || 'present';
        """)
        # The indicator exists even if hidden (it transitions to display:none)
        results.record(
            "Loading indicator (#rerank-loading) created",
            loading_indicator != "not_found",
            f"Status: {loading_indicator}"
        )
    except Exception as e:
        results.record("Loading indicator created", False, f"Error: {e}")

    # Check 2f: Green masthead border (html.rerank-active)
    try:
        is_active = driver.execute_script(
            "return document.documentElement.classList.contains('rerank-active');"
        )
        results.record(
            "html.rerank-active class present (green masthead border)",
            is_active,
            "Class is present" if is_active else "Class NOT present -- mode may be 'off'"
        )
    except Exception as e:
        results.record("html.rerank-active class present", False, f"Error: {e}")


# ============================================================
# TEST 3: Mode Activation Test
# ============================================================

def test_mode_activation(driver):
    """Activate a mode via chrome.storage and verify scoring runs."""
    print("\n--- Test 3: Mode Activation Test ---")

    # First, set the mode via chrome.storage
    try:
        # We need to use the extension's own context to access chrome.storage.
        # Content scripts share the page's JS context but have access to chrome.storage.
        # However, from Selenium we execute in the PAGE context, not the content script context.
        # Workaround: use chrome.storage via the content script by dispatching a custom event
        # or by navigating to a chrome-extension:// page.

        # Approach: Use the devtools protocol to set storage, or use executeScript
        # in the extension's background page. For simplicity, let's try
        # executing in the page context and sending a message that the content script
        # picks up, OR use the CDP to talk to the service worker.

        # Simplest approach: use Selenium's execute_cdp_cmd to evaluate in the
        # extension's service worker context.

        # First, let's try the direct approach -- the content script listens on
        # chrome.storage.onChanged, so if we can set storage from any extension context...

        # Let's navigate to the extension's background page (service worker) and set storage there.
        # For MV3 extensions, the service worker URL is:
        #   chrome-extension://<extension-id>/background.js
        # But we need the extension ID first.

        # Get extension ID from chrome://extensions
        ext_id = driver.execute_script("""
            // Try to get extension ID from our content script's runtime
            // This won't work from page context. Return null.
            return null;
        """)

        # Alternative: find the extension ID by checking the loaded extensions
        # via chrome://extensions or by examining the chrome-extension:// URL pattern.
        # Let's try a different approach: open a new tab to the extension popup.

        # Pragmatic approach: use CDP (Chrome DevTools Protocol) to set storage
        # This works because Selenium's Chrome driver supports CDP commands.
        # We can execute JS in the extension's service worker.

        # Get all targets to find the extension's service worker
        try:
            targets = driver.execute_cdp_cmd("Target.getTargets", {})
            sw_target = None
            ext_id = None
            for target in targets.get("targetInfos", []):
                if target.get("type") == "service_worker" and "Rerank" in target.get("title", ""):
                    sw_target = target
                    # Extract extension ID from URL: chrome-extension://<id>/background.js
                    url = target.get("url", "")
                    if "chrome-extension://" in url:
                        ext_id = url.split("chrome-extension://")[1].split("/")[0]
                    break
                # Also check by URL pattern
                if target.get("type") == "service_worker" and "chrome-extension://" in target.get("url", ""):
                    url = target.get("url", "")
                    ext_id = url.split("chrome-extension://")[1].split("/")[0]
                    sw_target = target
                    # We found a service worker -- might be ours

            if ext_id:
                print(f"  Found extension ID: {ext_id}")
            else:
                print("  Could not find extension service worker via CDP")
        except Exception as e:
            print(f"  CDP target discovery failed: {e}")
            ext_id = None

        # If we have the extension ID, navigate to a page within the extension
        # and use chrome.storage from there
        if ext_id:
            # Open the extension's popup page in the current tab to get extension context
            popup_url = f"chrome-extension://{ext_id}/popup/popup.html"
            driver.execute_script(f"window.open('{popup_url}', '_blank');")
            time.sleep(1)

            # Switch to the new tab
            handles = driver.window_handles
            if len(handles) > 1:
                driver.switch_to.window(handles[-1])
                time.sleep(1)

                # Now we're in extension context -- set chrome.storage
                try:
                    driver.execute_script("""
                        chrome.storage.local.set({
                            activeMode: "tech",
                            enabled: true,
                            effectiveBoostedKeywords: ["python", "tutorial", "programming", "javascript", "code", "learn"],
                            effectiveBlockedKeywords: ["prank", "drama", "gone wrong"],
                            effectiveBoostedChannels: [],
                            effectiveBlockedChannels: []
                        });
                    """)
                    print("  Set chrome.storage: activeMode='tech' with boost keywords")
                    storage_set = True
                except Exception as e:
                    print(f"  Failed to set chrome.storage from popup: {e}")
                    storage_set = False

                # Close the popup tab and switch back to YouTube
                driver.close()
                driver.switch_to.window(handles[0])
                time.sleep(1)
            else:
                storage_set = False
                print("  Could not open extension popup tab")
        else:
            storage_set = False
            print("  Skipping chrome.storage -- extension ID not found")
            print("  (This is expected if headless mode doesn't load extensions)")

        if not storage_set:
            # Fallback: try using CDP to execute in the service worker
            try:
                # Attach to the service worker target
                if sw_target:
                    session = driver.execute_cdp_cmd("Target.attachToTarget", {
                        "targetId": sw_target["targetId"],
                        "flatten": True
                    })
                    session_id = session.get("sessionId")
                    if session_id:
                        driver.execute_cdp_cmd("Runtime.evaluate", {
                            "expression": """
                                chrome.storage.local.set({
                                    activeMode: "tech",
                                    enabled: true,
                                    effectiveBoostedKeywords: ["python", "tutorial", "programming", "javascript", "code", "learn"],
                                    effectiveBlockedKeywords: ["prank", "drama", "gone wrong"],
                                    effectiveBoostedChannels: [],
                                    effectiveBlockedChannels: []
                                });
                            """
                        })
                        print("  Set chrome.storage via CDP service worker")
                        storage_set = True
            except Exception as e:
                print(f"  CDP fallback also failed: {e}")

    except Exception as e:
        results.record("Set activeMode via chrome.storage", False, f"Error: {e}")
        storage_set = False

    if not storage_set:
        results.skip("Set activeMode via chrome.storage",
                      "Could not access chrome.storage -- extension may not be loaded")
        results.skip("Boosted cards after mode activation", "Depends on storage access")
        results.skip("Score badges after mode activation", "Depends on storage access")
        results.skip("Boosted count > 0", "Depends on storage access")
        return

    results.record("Set activeMode via chrome.storage", storage_set, "Mode: tech")

    # Wait for the pipeline to re-run after the storage change
    print("  Waiting for pipeline to reprocess (3s)...")
    time.sleep(3)

    # Scroll to ensure content is visible
    scroll_page(driver, 300)
    time.sleep(1)

    # Check for boosted cards
    try:
        boosted_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-boosted').length;"
        )
        results.record(
            "Boosted cards after mode activation",
            boosted_count > 0,
            f"Found {boosted_count} boosted card(s)"
        )
    except Exception as e:
        results.record("Boosted cards after mode activation", False, f"Error: {e}")
        boosted_count = 0

    # Check for score badges
    try:
        badge_count = driver.execute_script(
            "return document.querySelectorAll('.rerank-score-badge').length;"
        )
        results.record(
            "Score badges after mode activation",
            badge_count > 0,
            f"Found {badge_count} badge(s)"
        )
    except Exception as e:
        results.record("Score badges after mode activation", False, f"Error: {e}")

    # Verify boosted count is positive
    results.record(
        "Boosted count > 0 after tech mode",
        boosted_count > 0,
        f"Boosted: {boosted_count} (search: 'python tutorial' + boost keywords: python, tutorial, etc.)"
    )

    # Check the html.rerank-active class is set
    try:
        is_active = driver.execute_script(
            "return document.documentElement.classList.contains('rerank-active');"
        )
        results.record(
            "html.rerank-active after mode activation",
            is_active,
            "Active" if is_active else "Not active"
        )
    except Exception as e:
        results.record("html.rerank-active after mode activation", False, f"Error: {e}")


# ============================================================
# TEST 4: Card Scraping Test (Testing Interface)
# ============================================================

def test_card_scraping(driver):
    """Use the content script's testing interface to verify scraping."""
    print("\n--- Test 4: Card Scraping Test (Testing Interface) ---")

    # Re-inject log interceptor to capture fresh output
    inject_log_interceptor(driver)

    # Test 4a: Send 'list' command via postMessage
    try:
        driver.execute_script("""
            window.__rerankLogs = [];  // Reset captured logs
            window.postMessage({type: 'RERANK_TEST', command: 'list'}, '*');
        """)
        time.sleep(2)

        # Read back the intercepted logs
        list_logs = get_intercepted_logs(driver)
        list_messages = [log for log in list_logs if "Listing" in str(log) or ". [" in str(log)]

        results.record(
            "Testing interface: 'list' command returns video data",
            len(list_messages) > 0,
            f"Captured {len(list_messages)} list output line(s)"
        )

        # Print first few video titles from the list
        video_lines = [log for log in list_logs if ". [" in str(log)]
        if video_lines:
            print("         Sample videos:")
            for line in video_lines[:5]:
                print(f"           {str(line)[:100]}")
        elif list_logs:
            for log_line in list_logs[:5]:
                print(f"         Log: {str(log_line)[:120]}")

    except Exception as e:
        results.record("Testing interface: 'list' command", False, f"Error: {e}")

    # Also check via browser console logs
    console_list_logs = get_console_logs(driver, "[Rerank] Listing")
    if console_list_logs:
        print(f"         Also found {len(console_list_logs)} 'Listing' message(s) in browser logs")

    # Test 4b: Send 'scores' command
    try:
        driver.execute_script("""
            window.__rerankLogs = [];  // Reset
            window.postMessage({type: 'RERANK_TEST', command: 'scores'}, '*');
        """)
        time.sleep(2)

        scores_logs = get_intercepted_logs(driver)
        score_messages = [log for log in scores_logs if "score" in str(log).lower() or "VISIBLE" in str(log) or "HIDDEN" in str(log)]

        results.record(
            "Testing interface: 'scores' command returns score breakdowns",
            len(score_messages) > 0,
            f"Captured {len(score_messages)} score line(s)"
        )

        if score_messages:
            print("         Sample scores:")
            for line in score_messages[:5]:
                print(f"           {str(line)[:120]}")

    except Exception as e:
        results.record("Testing interface: 'scores' command", False, f"Error: {e}")

    # Test 4c: Send 'status' command
    try:
        driver.execute_script("""
            window.__rerankLogs = [];  // Reset
            window.postMessage({type: 'RERANK_TEST', command: 'status'}, '*');
        """)
        time.sleep(1)

        status_logs = get_intercepted_logs(driver)
        status_messages = [log for log in status_logs if "Status" in str(log) or "Unique" in str(log) or "MAX_CARDS" in str(log)]

        results.record(
            "Testing interface: 'status' command returns extension state",
            len(status_logs) > 0,
            f"Captured {len(status_logs)} status line(s)"
        )

        if status_logs:
            for line in status_logs[:6]:
                print(f"         {str(line)[:120]}")

    except Exception as e:
        results.record("Testing interface: 'status' command", False, f"Error: {e}")


# ============================================================
# TEST 5: Navigation Test
# ============================================================

def test_navigation(driver):
    """Navigate from search results to a video page and verify re-processing."""
    print("\n--- Test 5: Navigation Test ---")

    # Re-inject log interceptor
    inject_log_interceptor(driver)

    # Try clicking a video link from the search results
    try:
        # Find the first clickable video link
        video_link = None
        try:
            video_link = driver.execute_script("""
                // Find the first video link on the search page
                const selectors = [
                    'ytd-video-renderer a#video-title',
                    'ytd-video-renderer a#thumbnail',
                    'a[href*="watch?v="]'
                ];
                for (const sel of selectors) {
                    const el = document.querySelector(sel);
                    if (el && el.href && el.href.includes('watch')) {
                        return el.href;
                    }
                }
                return null;
            """)
        except Exception:
            pass

        if video_link:
            print(f"  Navigating to: {video_link[:80]}...")
            driver.get(video_link)
        else:
            print(f"  No video link found, using fallback URL: {WATCH_URL}")
            driver.get(WATCH_URL)

        # Wait for the new page to load
        time.sleep(5)

        # Re-inject log interceptor on the new page
        inject_log_interceptor(driver)

        # Wait for the pipeline to run on the new page
        time.sleep(3)

    except Exception as e:
        results.record("Navigate to video page", False, f"Error: {e}")
        return

    # Check 5a: Navigation detected log
    console_logs = get_console_logs(driver, "[Rerank]")
    nav_detected = any("Navigation detected" in str(msg) for msg in console_logs)

    # Also check intercepted logs
    intercepted = get_intercepted_logs(driver)
    nav_in_intercepted = any("Navigation detected" in str(msg) for msg in intercepted)

    results.record(
        "Navigation detected message in console",
        nav_detected or nav_in_intercepted,
        "Found 'Navigation detected'" if (nav_detected or nav_in_intercepted) else
        "Not found (may have fired before interceptor was injected)"
    )

    # Check 5b: New cards found (sidebar videos on watch page)
    try:
        sidebar_cards = driver.execute_script("""
            return document.querySelectorAll(
                'ytd-compact-video-renderer, yt-lockup-view-model, ytd-video-renderer'
            ).length;
        """)
        results.record(
            "Sidebar/related video cards found on watch page",
            sidebar_cards > 0,
            f"Found {sidebar_cards} card(s)"
        )
    except Exception as e:
        results.record("Sidebar video cards found", False, f"Error: {e}")

    # Check 5c: Pipeline ran on the new page (look for "Scraped" or "Reordered" logs)
    all_logs = console_logs + intercepted
    pipeline_ran = any(
        ("Scraped" in str(msg) or "Reordered" in str(msg) or "Done:" in str(msg))
        for msg in all_logs
    )
    results.record(
        "Pipeline ran after navigation (Scraped/Reordered logs)",
        pipeline_ran,
        f"Total [Rerank] logs on watch page: {len(all_logs)}"
    )

    if all_logs:
        print("         Watch page logs:")
        for msg in all_logs[:8]:
            print(f"           {str(msg)[:120]}")

    # Check 5d: Content script is still alive (Ready message)
    ready_logs = [m for m in console_logs if "Ready" in str(m)]
    results.record(
        "Content script active on watch page",
        len(ready_logs) > 0 or pipeline_ran,
        f"Ready messages: {len(ready_logs)}, Pipeline ran: {pipeline_ran}"
    )


# ============================================================
# MAIN
# ============================================================

def main():
    print("=" * 60)
    print("Rerank Everything - Extension Test Suite")
    print("=" * 60)
    print(f"Extension: {EXTENSION_DIR}")
    print(f"Headless: {USE_HEADLESS}")
    print()

    driver = None

    try:
        # Attempt to create the driver
        try:
            driver = setup_driver(headless=USE_HEADLESS)
            print("Driver created successfully.\n")
        except WebDriverException as e:
            error_msg = str(e)
            if USE_HEADLESS and ("extension" in error_msg.lower() or "headless" in error_msg.lower()):
                print("WARNING: Headless mode failed (possibly extension loading not supported).")
                print("Retrying without --headless...\n")
                try:
                    driver = setup_driver(headless=False)
                    print("Driver created in headful mode.\n")
                except WebDriverException as e2:
                    print(f"FATAL: Could not create driver even in headful mode: {e2}")
                    print("Make sure chromium-browser and chromedriver are installed.")
                    print("  apt install chromium-browser chromium-chromedriver")
                    return False
            else:
                print(f"FATAL: Could not create Chrome driver: {e}")
                print("Make sure chromium-browser and chromedriver are installed:")
                print("  apt install chromium-browser chromium-chromedriver")
                return False

        # Run all tests sequentially
        test_extension_loads(driver)
        test_search_page(driver)
        test_mode_activation(driver)
        test_card_scraping(driver)
        test_navigation(driver)

    except KeyboardInterrupt:
        print("\nTest interrupted by user.")
    except Exception as e:
        print(f"\nUnexpected error during testing: {e}")
        traceback.print_exc()
    finally:
        if driver:
            try:
                driver.quit()
                print("\nDriver closed.")
            except Exception:
                pass

    # Print summary
    all_passed = results.summary()

    if not all_passed:
        print("\nTROUBLESHOOTING:")
        print("  - If extension did not load: headless Chrome may not support extensions.")
        print("    Run with: RERANK_HEADLESS=0 xvfb-run python test_extension.py")
        print("  - If YouTube didn't load properly: check your internet connection.")
        print("  - If chromedriver version mismatch: update chromedriver to match your Chrome version.")
        print("  - Ensure the extension directory exists and contains manifest.json:")
        print(f"    {EXTENSION_DIR}")

    return all_passed


if __name__ == "__main__":
    success = main()
    sys.exit(0 if success else 1)
