"""
Selenium script to deeply inspect yt-lockup-view-model and homepage structure.
"""

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.chrome.service import Service
import time

def setup_driver():
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1920,4000")  # Tall window to trigger lazy load
    options.add_argument("--disable-gpu")
    options.add_argument("--disable-software-rasterizer")
    options.add_argument("--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36")
    options.binary_location = "/usr/bin/chromium-browser"
    service = Service(executable_path="/usr/bin/chromedriver")
    driver = webdriver.Chrome(service=service, options=options)
    return driver

def dump_tree(element, depth=0, max_depth=10):
    if depth > max_depth:
        return ""
    tag = element.tag_name
    el_id = element.get_attribute("id") or ""
    classes = element.get_attribute("class") or ""
    text = ""
    try:
        t = element.text or ""
        if t and depth >= 3:
            text = t[:100].replace("\n", " ").strip()
    except:
        pass

    indent = "  " * depth
    id_str = f' id="{el_id}"' if el_id else ""
    class_str = f' class="{classes[:100]}"' if classes else ""
    text_str = f' TEXT="{text}"' if text else ""
    href = ""
    if tag == "a":
        h = element.get_attribute("href")
        if h:
            href = f' href="{h[:80]}"'
    src = ""
    if tag == "img":
        s = element.get_attribute("src")
        if s:
            src = f' src="{s[:80]}"'

    result = f"{indent}<{tag}{id_str}{class_str}{href}{src}{text_str}>\n"

    children = element.find_elements(By.XPATH, "./*")
    for child in children[:30]:
        result += dump_tree(child, depth + 1, max_depth)
    return result

def inspect():
    driver = setup_driver()

    try:
        # ====================================================
        # PART 1: Homepage with scrolling
        # ====================================================
        print("=" * 70)
        print("HOMEPAGE - Loading with scroll simulation")
        print("=" * 70)

        driver.get("https://www.youtube.com")
        time.sleep(3)

        # Dismiss consent if needed
        try:
            btns = driver.find_elements(By.CSS_SELECTOR, "button")
            for btn in btns:
                if btn.text and ("accept" in btn.text.lower() or "reject" in btn.text.lower()):
                    btn.click()
                    time.sleep(2)
                    break
        except:
            pass

        # Scroll down to trigger lazy loading
        for i in range(5):
            driver.execute_script("window.scrollBy(0, 1000)")
            time.sleep(1)
        driver.execute_script("window.scrollTo(0, 0)")
        time.sleep(2)

        # Check what's on the page now
        all_selectors = [
            "ytd-rich-item-renderer",
            "ytd-video-renderer",
            "ytd-compact-video-renderer",
            "ytd-reel-item-renderer",
            "yt-lockup-view-model",
            "ytd-rich-section-renderer",
            "ytd-rich-shelf-renderer",
            "ytd-rich-grid-row",
            "ytd-rich-grid-media",
            "ytd-shorts-shelf-renderer",
            "ytm-shorts-lockup-view-model",
            "ytd-reel-shelf-renderer",
        ]

        print("\nElements found after scrolling:")
        for sel in all_selectors:
            els = driver.find_elements(By.CSS_SELECTOR, sel)
            if els:
                print(f"  {len(els):3d} x <{sel}>")

        # Check the grid #contents structure again
        print("\n--- Grid #contents structure ---")
        grid = driver.find_elements(By.CSS_SELECTOR, "ytd-rich-grid-renderer")
        if grid:
            contents = grid[0].find_elements(By.CSS_SELECTOR, ":scope > #contents")
            if contents:
                children = contents[0].find_elements(By.XPATH, "./*")
                print(f"#contents has {len(children)} direct children:")
                for i, child in enumerate(children[:25]):
                    tag = child.tag_name
                    el_id = child.get_attribute("id") or ""
                    cls = (child.get_attribute("class") or "")[:50]
                    inner = len(child.find_elements(By.XPATH, "./*"))
                    text_preview = ""
                    try:
                        t = child.text
                        if t:
                            text_preview = t[:60].replace("\n"," ")
                    except:
                        pass
                    print(f"  [{i:2d}] <{tag}> id={el_id} class={cls} ({inner} ch) {text_preview}")

        # ====================================================
        # If we found ytd-rich-item-renderer, dump one
        # ====================================================
        rich_items = driver.find_elements(By.CSS_SELECTOR, "ytd-rich-item-renderer")
        if rich_items:
            print(f"\n--- FULL TREE: first ytd-rich-item-renderer (of {len(rich_items)}) ---")
            print(dump_tree(rich_items[0], max_depth=10))

            print(f"\n--- Parent chain for ytd-rich-item-renderer ---")
            el = rich_items[0]
            for d in range(8):
                tag = el.tag_name
                eid = el.get_attribute("id") or ""
                ecls = (el.get_attribute("class") or "")[:50]
                nch = len(el.find_elements(By.XPATH, "./*"))
                print(f"  {'  '*d}{tag} #{eid} .{ecls} ({nch} children)")
                try:
                    el = el.find_element(By.XPATH, "..")
                    if el.tag_name == "html":
                        break
                except:
                    break

        # If we found ytd-rich-section-renderer, dump its structure
        sections = driver.find_elements(By.CSS_SELECTOR, "ytd-rich-section-renderer")
        if sections:
            print(f"\n--- FIRST ytd-rich-section-renderer tree (depth=5) ---")
            print(dump_tree(sections[0], max_depth=5))

        # If we found Shorts shelf
        shorts = driver.find_elements(By.CSS_SELECTOR, "ytd-rich-shelf-renderer, ytd-reel-shelf-renderer")
        if shorts:
            print(f"\n--- SHORTS SHELF ({shorts[0].tag_name}) inner structure (depth=4) ---")
            print(dump_tree(shorts[0], max_depth=4))

        # ====================================================
        # PART 2: Deep dive into yt-lockup-view-model
        # ====================================================
        print("\n" + "=" * 70)
        print("PART 2: yt-lockup-view-model DEEP DIVE")
        print("=" * 70)

        # Navigate to a video to see sidebar lockups
        driver.get("https://www.youtube.com/results?search_query=lofi+hip+hop")
        time.sleep(5)

        lockups = driver.find_elements(By.CSS_SELECTOR, "yt-lockup-view-model")
        if lockups:
            print(f"\nFound {len(lockups)} yt-lockup-view-model elements")
            print(f"\n--- FULL TREE: first yt-lockup-view-model ---")
            print(dump_tree(lockups[0], max_depth=10))

            if len(lockups) > 1:
                print(f"\n--- FULL TREE: second yt-lockup-view-model ---")
                print(dump_tree(lockups[1], max_depth=10))

            # Check what selectors work inside lockups
            print("\n--- Selector tests inside yt-lockup-view-model ---")
            test_selectors = [
                "#video-title",
                "a#video-title",
                "h3",
                ".yt-lockup-metadata-view-model-wiz__title",
                ".yt-lockup-metadata-view-model__title",
                "yt-formatted-string",
                ".yt-core-attributed-string",
                "a[href*='watch']",
                "a[href*='shorts']",
                "img",
                "[class*='channel']",
                "[class*='metadata']",
                "yt-lockup-metadata-view-model",
            ]

            for sel in test_selectors:
                try:
                    inside = lockups[0].find_elements(By.CSS_SELECTOR, sel)
                    if inside:
                        texts = []
                        for e in inside[:3]:
                            t = e.text[:50] if e.text else ""
                            h = e.get_attribute("href")
                            s = e.get_attribute("src")
                            info = t or h or s or "(no text/href/src)"
                            texts.append(info[:60])
                        print(f"  {sel}: {len(inside)} found | {texts}")
                except Exception as e:
                    print(f"  {sel}: ERROR {e}")

        # Also get the raw HTML of the first lockup
        if lockups:
            html = lockups[0].get_attribute("outerHTML")
            print(f"\n--- RAW outerHTML of first yt-lockup-view-model ({len(html)} chars) ---")
            print(html[:4000])

        # ====================================================
        # PART 3: Watch page sidebar lockups
        # ====================================================
        print("\n" + "=" * 70)
        print("PART 3: WATCH PAGE SIDEBAR")
        print("=" * 70)

        links = driver.find_elements(By.CSS_SELECTOR, "a[href*='watch?v=']")
        if links:
            url = links[0].get_attribute("href")
            print(f"Navigating to: {url}")
            driver.get(url)
            time.sleep(5)

            # Scroll to load sidebar
            driver.execute_script("window.scrollBy(0, 500)")
            time.sleep(2)

            lockups = driver.find_elements(By.CSS_SELECTOR, "yt-lockup-view-model")
            print(f"\nSidebar lockups found: {len(lockups)}")

            if lockups:
                print(f"\n--- First sidebar lockup tree ---")
                print(dump_tree(lockups[0], max_depth=10))

                # Parent chain
                print(f"\n--- Parent chain for sidebar lockup ---")
                el = lockups[0]
                for d in range(8):
                    tag = el.tag_name
                    eid = el.get_attribute("id") or ""
                    ecls = (el.get_attribute("class") or "")[:50]
                    nch = len(el.find_elements(By.XPATH, "./*"))
                    print(f"  {'  '*d}{tag} #{eid} .{ecls} ({nch} children)")
                    try:
                        el = el.find_element(By.XPATH, "..")
                        if el.tag_name == "html":
                            break
                    except:
                        break

            # Also check for classic compact renderers
            compacts = driver.find_elements(By.CSS_SELECTOR, "ytd-compact-video-renderer")
            print(f"\nytd-compact-video-renderer found: {len(compacts)}")

        print("\n" + "=" * 70)
        print("DONE!")
        print("=" * 70)

    except Exception as e:
        print(f"ERROR: {e}")
        import traceback
        traceback.print_exc()
    finally:
        driver.quit()

if __name__ == "__main__":
    inspect()
