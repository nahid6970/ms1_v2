# Gemini Live App - Usage Tracking Issue

## Problem
Voice and Text modes in the Gemini Live app do not register model usage in the Gemini CLI tool's `model_usage_counts`.

## Root Cause
The Gemini Live app has three modes with different implementations:

### 1. Voice Mode (NO usage tracking)
- **Implementation**: Calls `ai.live.connect()` directly via `@google/genai` SDK
- **Location**: `server.js`, WebSocket connection handler
- **Usage tracking**: ❌ None - bypasses `gemini_cli.py` entirely

### 2. Text Mode (NO usage tracking)
- **Implementation**: Calls `ai.models.generateContent()` directly via `@google/genai` SDK
- **Message type**: `textModel`
- **Location**: `server.js` line ~70-80
- **Usage tracking**: ❌ None - bypasses `gemini_cli.py` entirely

### 3. CLI Mode (HAS usage tracking)
- **Implementation**: Spawns Python subprocess running `gemini_cli.py -p`
- **Message type**: `cliModel`
- **Location**: `server.js` line ~85+
- **Usage tracking**: ✅ **Works correctly** - calls `record_model_usage(client.model)` in `run_turn()`

## Why This Happens
Voice and Text modes were designed for real-time performance and direct SDK access. They use the Google GenAI SDK directly without going through the CLI wrapper, so the CLI's usage tracking function (`record_model_usage()`) is never called.

## Solutions

### Option 1: Add Usage Tracking to Voice/Text Modes (Recommended)
Modify `server.js` to increment usage counts after successful Voice/Text API calls by:

1. **Create a usage tracking endpoint** in `server.js` that writes to `model_prefs.json`
2. **Call it after each successful response** in both Voice and Text modes
3. Use the same atomic write pattern as `record_proxy_model_usage()` in Python

**Pros**: 
- Complete usage tracking across all modes
- Consistent with existing CLI tracking

**Cons**: 
- Requires implementing JSON file locking in Node.js
- Duplicate logic between Python and JavaScript

### Option 2: Route All Requests Through CLI
Make Voice and Text modes use `gemini_cli.py` with new flags like `--voice` or `--text`:

```javascript
// Instead of calling SDK directly:
const result = await ai.models.generateContent({...});

// Call CLI:
const child = spawn('python', ['gemini_cli.py', '-p', message.text, '--password', cfg.cli_api_password]);
```

**Pros**: 
- Single source of truth for all API calls
- Automatic usage tracking
- Consistent error handling and logging

**Cons**: 
- Higher latency for Voice/Text modes
- More complex subprocess management

### Option 3: Post-process Usage from Logs
Add logging to Voice/Text modes and periodically parse logs to update usage counts.

**Pros**: 
- Minimal changes to existing code

**Cons**: 
- Not real-time
- Fragile (depends on log format)
- Risk of missing entries

### Option 4: Accept Current Behavior (Not Recommended)
Document that only CLI mode tracks usage and use CLI mode for work that needs tracking.

**Pros**: 
- No code changes needed

**Cons**: 
- Incomplete usage data
- User confusion

## Recommendation
**Implement Option 1** - Add usage tracking to Voice and Text modes in `server.js`.

### Implementation Steps:

1. Add a usage tracking function in `server.js`:
```javascript
function recordModelUsage(model, amount = 1) {
  const modelPrefsPath = 'C:/Users/nahid/delta/ms1/Gemini_CLI/model_prefs.json';
  // Read current prefs
  // Increment model_usage_counts[model]
  // Write back atomically
}
```

2. Call after successful Voice responses:
```javascript
callbacks: {
  onmessage: message => {
    // ... existing code ...
    if (content?.turnComplete) {
      recordModelUsage(session.model || cfg.model || 'gemini-4-live');
      send({ type: 'turnComplete' });
    }
  }
}
```

3. Call after successful Text responses:
```javascript
const result = await ai.models.generateContent({...});
recordModelUsage(message.model || cfg.text_model || 'gemini-3.5-flash-lite');
send({ type: 'textReply', text: result.text || '' });
```

## Current Status
- ✅ CLI mode tracks usage correctly (confirmed in code)
- ❌ Voice mode does not track usage
- ❌ Text mode does not track usage
- ✅ Proxy mode tracks usage (added in commit ba0d805)

## Related Files
- `C:\Users\nahid\delta\ms1\statusbar\gemini-live-app\server.js` - Main server with Voice/Text/CLI handling
- `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py` - CLI with `record_model_usage()` function
- `C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json` - Usage counts storage
- `C:\Users\nahid\delta\ms1\Gemini_CLI\INTEGRATIONS.md` - Integration documentation
