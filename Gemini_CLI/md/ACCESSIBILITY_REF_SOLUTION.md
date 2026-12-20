# Accessibility @ref Solution - Quick Reference

> **📖 For complete documentation, see [BROWSER_AUTOMATION_GUIDE.md](BROWSER_AUTOMATION_GUIDE.md)**

## The Problem

Your form doesn't use standard HTML `name` attributes. It only has accessibility tree `@ref` values.

## The Solution

Use `@ref` selectors from `browser_snapshot()`:

```bash
browser_snapshot()
→ textbox "আবেদনকারীর নাম (বাংলায়)" [ref=e2339]

browser_type('@e2339', 'নাহিদ আহমেদ')
→ ✅ Works!
```

## Why First Field Worked, Second Failed

**First field:**
- Has both: HTML `name="name"` AND accessibility `ref=e2356`
- `browser_type('[name="name"]', 'text')` ✅ Works

**Second field:**
- Only has: accessibility `ref=e2339`
- NO `name` attribute
- `browser_type('[name="bn_name"]', 'text')` ❌ Fails
- `browser_type('@e2339', 'text')` ✅ Works

## Quick Reference

| Form Type | Selector Type | Example |
|-----------|---------------|---------|
| Standard HTML | CSS | `browser_type('[name="email"]', 'value')` |
| Modern React/Vue | @ref | `browser_type('@e1234', 'value')` |

## See Also

- [BROWSER_AUTOMATION_GUIDE.md](BROWSER_AUTOMATION_GUIDE.md) - Complete guide with examples

### Standard Forms (What we expected)
```html
<input name="bn_name" id="bengali_name" type="text">
```
- Has `name="bn_name"` attribute
- Can target with: `browser_type('[name="bn_name"]', 'text')`
- ✅ Works with CSS selectors

### Your Form (What actually exists)
```
textbox "আবেদনকারীর নাম (বাংলায়)" [required, ref=e2339]
```
- **NO name attribute**
- **NO id attribute**  
- Only has accessibility tree `ref=e2339`
- ❌ CSS selectors don't work
- ✅ Must use `@e2339` ref selector

## Why First Field Worked, Second Failed

**First field (English name):**
```
textbox "Applicant's Name" [required, ref=e2356]
```
- **Also has** `input[name="name"]` in actual HTML DOM
- So `browser_type('[name="name"]', 'Nahid Ahmed')` ✅ WORKED

**Second field (Bangla name):**
```
textbox "আবেদনকারীর নাম (বাংলায়)" [required, ref=e2339]
```
- **Does NOT have** `name` attribute in DOM
- So `browser_type('[name="bn_name"]', 'text')` ❌ FAILED
- Must use: `browser_type('@e2339', 'text')` ✅ WORKS

## The Solution: Use @refs from browser_snapshot()

### Correct Workflow

```bash
1. browser_open(url)
   → Opens page

2. browser_snapshot()
   → Returns accessibility tree:
   textbox "Applicant's Name" [ref=e2356]
   textbox "আবেদনকারীর নাম (বাংলায়)" [ref=e2339]
   textbox "Father's Name" [ref=e2340]
   ...

3. browser_type('@e2356', 'Nahid Ahmed')
   → ✅ Fills English name

4. browser_type('@e2339', 'নাহিদ আহমেদ')
   → ✅ Fills Bangla name

5. browser_type('@e2340', 'MD NURUL AMIN')
   → ✅ Fills father name
```

## What I Fixed

### 1. Updated `browser_inspect_form()`
- Now uses `agent-browser get html body` instead of `snapshot`
- Gets actual HTML DOM, not accessibility tree
- Parses for `name=` and `id=` attributes
- **Fallback:** If no fields found, tells AI to use `browser_snapshot()` for @refs

### 2. Updated tool descriptions
- `browser_type`, `browser_click`, `browser_select` now document @ref support
- Added examples: `browser_type('@e2339', 'text')`
- Explains when to use @refs vs CSS selectors

### 3. Updated system instruction
- Added guidance: "If form has no name/id, use browser_snapshot() for @refs"
- Explicit instruction to use @ref selectors when CSS fails

## How agent-browser @refs Work

**agent-browser** supports multiple selector types:

### CSS Selectors
```bash
browser_type('[name="email"]', 'test@example.com')
browser_click('#submit-button')
browser_select('[name="country"]', 'Bangladesh')
```

### Accessibility @refs
```bash
browser_type('@e2339', 'নাহিদ আহমেদ')
browser_click('@e1234')
browser_select('@e5678', 'Male')
```

### How to Get @refs
```bash
browser_snapshot()
```

Returns:
```
textbox "আবেদনকারীর নাম (বাংলায়)" [required, ref=e2339]
                                              ^^^^^^^^
                                              Use this!
```

## Why This Happens

Some modern web applications use:
- **React/Vue components** without `name` attributes
- **Shadow DOM** that hides actual HTML structure
- **Accessibility tree** as primary element identification
- **Dynamic IDs** that change on each page load

This form is likely built with a modern framework that relies on accessibility attributes instead of traditional HTML form attributes.

## Comparison

### Old Approach (Failed)
```
browser_inspect_form()
→ No fields found (because no name/id attributes)

browser_type('[name="bn_name"]', 'text')
→ ❌ Element not found

Fall back to screenshots + mouse clicks
→ ❌ Unreliable, slow, Unicode issues
```

### New Approach (Works)
```
browser_snapshot()
→ Returns accessibility tree with @refs

browser_type('@e2339', 'নাহিদ আহমেদ')
→ ✅ Works perfectly

All fields filled via @refs
→ ✅ Fast, reliable, Unicode support
```

## Test It

```bash
# In Gemini CLI
agent-browser open --headed "https://ndr.teletalk.com.bd/..."
fill form using @Job_Application_Profile_details.md
```

The AI will now:
1. Open browser ✓
2. Try `browser_inspect_form()` → finds no fields
3. Fall back to `browser_snapshot()` → gets @refs
4. Fill form using `browser_type('@e2339', 'value')` ✓
5. Complete form successfully ✓

## Mapping Profile to @refs

From your session, here's the mapping:

```
Field                                  @ref      Value
========================================================================================================
Applicant's Name                       @e2356    Nahid Ahmed
আবেদনকারীর নাম (বাংলায়)              @e2339    নাহিদ আহমেদ
Father's Name                          @e2340    MD NURUL AMIN
পিতার নাম (বাংলায়)                   @e2341    নুরুল আমিন
Mother's Name                          @e2342    NAZMA BEGUM
মাতার নাম (বাংলায়)                   @e2343    নাজমা বেগম
Date of Birth (Month)                  @e2413    01
Date of Birth (Day)                    @e2414    01
Date of Birth (Year)                   @e2415    1999
Nationality (combobox)                 @e2344    Bangladeshi
Religion (combobox)                    @e2345    Islam
Gender (combobox)                      @e2346    Male
National ID (combobox)                 @e2347    Yes
Birth Registration (combobox)          @e2348    No
```

## Why browser_inspect_form() Still Useful

Even though this specific form doesn't use `name` attributes, `browser_inspect_form()` is still valuable for:

1. **Standard HTML forms** - Most forms DO use name/id attributes
2. **Mixed forms** - Some fields with names, some with @refs only
3. **Fallback detection** - If it finds no fields, signals to use @refs
4. **Field labels** - Can extract label text even if no name attribute

## Key Takeaway

**Modern web forms may not use HTML name attributes**. When CSS selectors fail:

1. ✅ Use `browser_snapshot()` to get accessibility tree
2. ✅ Extract `@ref` values (e.g., `@e2339`)
3. ✅ Use those refs as selectors: `browser_type('@e2339', 'value')`

This is T3-Code's approach too - **inspect first, adapt to what's available**! 🎯
