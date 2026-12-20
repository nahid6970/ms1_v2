# Agent-Browser Integration Plan

## The Issue

User runs: `agent-browser open --headed https://example.com`

**Expected:** AI should use agent-browser commands to interact with the page
**Actual:** AI uses screenshots and pixel-clicking instead

## Why This Happens

The AI doesn't know:
1. That agent-browser is available
2. That it should prefer browser automation over screenshots
3. What agent-browser commands exist
4. When to use browser automation vs screenshots

## The Solution

### Step 1: Detect agent-browser Availability

Add a tool to check if agent-browser is installed:

```python
def check_agent_browser() -> dict:
    """Check if agent-browser is available and return its capabilities."""
    result = subprocess.run(
        ["agent-browser", "--help"],
        capture_output=True,
        text=True,
        timeout=5
    )
    if result.returncode == 0:
        return {
            "available": True,
            "version": "detected",
            "commands": ["open", "click", "type", "select", "screenshot", "wait"]
        }
    return {"available": False}
```

### Step 2: Add Browser Automation Tools

```python
def browser_open(url: str, headed: bool = True) -> str:
    """Open URL in agent-browser controlled instance."""
    mode = "--headed" if headed else "--headless"
    result = subprocess.run(
        ["agent-browser", "open", mode, url],
        capture_output=True,
        text=True
    )
    return f"Opened {url} in browser. {result.stdout}"

def browser_click(selector: str) -> str:
    """Click element by CSS selector in agent-browser."""
    result = subprocess.run(
        ["agent-browser", "click", selector],
        capture_output=True,
        text=True
    )
    return f"Clicked {selector}. {result.stdout}"

def browser_type(selector: str, text: str) -> str:
    """Type text into element by CSS selector."""
    result = subprocess.run(
        ["agent-browser", "type", selector, text],
        capture_output=True,
        text=True
    )
    return f"Typed into {selector}. {result.stdout}"

def browser_fill_form(fields: dict) -> str:
    """Fill multiple form fields at once."""
    results = []
    for selector, value in fields.items():
        result = browser_type(selector, value)
        results.append(result)
    return "\n".join(results)
```

### Step 3: Update System Instruction

```python
DEFAULT_SYSTEM = (
    # ... existing instructions ...
    
    "BROWSER AUTOMATION (PRIORITY FOR WEB FORMS): "
    "When working with web pages or forms: "
    "1. First check if agent-browser is available with check_agent_browser(). "
    "2. If available, use browser automation tools (browser_open, browser_click, browser_type) "
    "   instead of screenshots and pixel clicking. "
    "3. Browser automation is MORE RELIABLE than screenshots for: "
    "   - Filling web forms "
    "   - Clicking buttons and links "
    "   - Interacting with dynamic JavaScript content "
    "4. Only fall back to screenshot-based automation if: "
    "   - agent-browser is not available "
    "   - Task involves desktop applications (not web browsers) "
    "   - Browser automation fails "
    
    # ... rest of instructions ...
)
```

### Step 4: Tool Definitions

Add to FUNCTIONS dict:

```python
"check_agent_browser": {
    "name": "check_agent_browser",
    "description": "Check if agent-browser is available for web automation. Returns availability and supported commands.",
    "parameters": {"type": "OBJECT", "properties": {}}
},
"browser_open": {
    "name": "browser_open",
    "description": "Open a URL in agent-browser controlled browser instance. Use this instead of screenshots for web forms.",
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "url": {"type": "STRING", "description": "URL to open"},
            "headed": {"type": "BOOLEAN", "description": "Show browser window (default: true)"}
        },
        "required": ["url"]
    }
},
"browser_click": {
    "name": "browser_click",
    "description": "Click element in agent-browser by CSS selector (e.g., 'input[name=\"email\"]', '#submit-btn')",
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "selector": {"type": "STRING", "description": "CSS selector for element to click"}
        },
        "required": ["selector"]
    }
},
"browser_type": {
    "name": "browser_type",
    "description": "Type text into input field in agent-browser by CSS selector",
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "selector": {"type": "STRING", "description": "CSS selector for input element"},
            "text": {"type": "STRING", "description": "Text to type"}
        },
        "required": ["selector", "text"]
    }
},
"browser_select": {
    "name": "browser_select",
    "description": "Select option from dropdown in agent-browser",
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "selector": {"type": "STRING", "description": "CSS selector for select element"},
            "value": {"type": "STRING", "description": "Option value or text to select"}
        },
        "required": ["selector", "value"]
    }
}
```

### Step 5: Workflow Example

**Bangladesh Government Form with agent-browser:**

```python
# Step 1: Check availability
check_agent_browser()
# Returns: {"available": true, "commands": [...]}

# Step 2: Open the form
browser_open(url="https://teletalk.com.bd/ndr/apply", headed=True)

# Step 3: Fill fields using CSS selectors
browser_type(selector='input[name="applicant_name"]', text="John Doe")
browser_type(selector='input[name="father_name"]', text="James Doe")
browser_type(selector='input[name="mother_name"]', text="Jane Doe")
browser_type(selector='input[name="mobile"]', text="01712345678")

# Step 4: Select dropdowns
browser_select(selector='select[name="gender"]', value="Male")
browser_select(selector='select[name="religion"]', value="Islam")

# Step 5: Submit
browser_click(selector='button[type="submit"]')
```

## Implementation Priority

1. ✅ **HIGH**: Create `check_agent_browser()` tool
2. ✅ **HIGH**: Create basic browser tools (open, click, type, select)
3. ✅ **MEDIUM**: Update system instruction to prefer browser automation
4. ✅ **MEDIUM**: Add browser tools to FUNCTIONS and execute_tool
5. ✅ **LOW**: Add advanced features (wait, screenshot from browser, execute JS)

## Benefits

**vs Screenshot approach:**
- ✅ **10x more reliable** - Direct DOM access
- ✅ **Works with dynamic content** - Handles JavaScript
- ✅ **Resolution independent** - No pixel coordinates
- ✅ **Handles scrolling** - Automatic viewport management
- ✅ **Multi-language support** - No OCR needed
- ✅ **Faster** - No image processing overhead

## Fallback Strategy

```
IF agent-browser available AND task involves web browser:
    USE browser automation
ELSE IF task involves desktop application:
    USE screenshot + UI detection
ELSE:
    USE screenshot + OCR + pixel clicking (current approach)
```

## Status

- Current: ❌ Not implemented
- Required: ✅ Implementation needed
- Complexity: 🟢 Low (mostly subprocess calls)
- Impact: 🔴 Critical for web form automation
