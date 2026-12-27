# Incident Report: Workspace Freeze Issues

This document tracks all workspace freeze incidents, their root causes, and resolutions.

---

## 🔴 CRITICAL FINDING: Kiro CLI Initialization Hang (2026-12-27)

**The 08:20 AM freeze was caused by Kiro reader threads never logging.** Three Kiro processes spawned but zero reader logs appeared. Most likely scenario: **Kiro CLI hung during initialization**, preventing readers from ever starting their logging loop.

**User Context:** Freeze occurred while actively using **Codex** (which was working perfectly). After switching workspaces and trying to start **Kiro**, the entire UI froze. User retried 3 times (spawning 3 Kiro processes), but none ever logged reader activity.

**The Fix Applied Today:**
- Added comprehensive logging to Kiro and Pi reader threads
- Logs will now show: "reader started", "reader exception", "reader finished"
- Next freeze will reveal whether readers start, crash, or hang

---

## Incident 2026-12-26 (Original Report)

**Date:** 2026-12-26  
**Time:** Various times  
**Agent:** Codex (gpt-6-luna), Pi, Kiro  
**Status:** UI completely frozen when starting agents  
**Root Cause:** Terminal session lock contention + missing reader exception logging

### Symptoms
- UI freezes when switching workspaces and starting agents (Codex, Pi, Kiro)
- Workspace/chat controls become completely unresponsive
- "Starting…" status displayed indefinitely
- App restart gets stuck at 8% progress when holding the `sessions_lock`
- No error messages or timeout notifications shown to user

### Technical Details

#### Problem 1: Lock Contention in Terminal Session Creation
The `api_session` endpoint held `sessions_lock` while creating a new `TerminalSession`, which could block for several seconds on Windows due to WinPTY initialization. This blocked all other workspace operations during the slowest part of terminal startup.

#### Problem 2: Missing Exception Logging in Agent Readers
When agent processes (Codex/Pi/Kiro) spawned successfully but their stdout/stderr reader threads crashed, no log entry was created. This made diagnosis impossible.

#### Problem 3: No Timeout Recovery
Agent startup had no overall timeout — if the process spawned but never responded, the UI would wait indefinitely.

### The Fix (2026-12-26)

1. **Terminal Session Lock Release:** Moved lock release to immediately after adding the session to the dict, before slow PTY initialization
2. **Codex Reader Logging:** Added comprehensive logging for Codex stdout/stderr readers
3. **Incident Logger:** Created `incident.log` for critical events

---

## Incident 2026-12-27 08:20 AM - Kiro Agent Freeze

**Date:** 2026-12-27  
**Time:** 08:20-08:26 AM  
**Agent:** Kiro (claude-sonnet-4.5)  
**Status:** UI completely frozen after starting Kiro agent  
**Root Cause:** Kiro stdout/stderr readers had no exception logging  
**User Context:** Freeze occurred **while using Codex** (user was actively chatting with Codex when switching to Kiro)

### Symptoms
- UI froze at 8:20 AM after user switched to Terminal TUI workspace
- **User was actively using Codex** when they started Kiro agent
- **THREE Kiro agent processes spawned:**
  - pid=14612 at 08:21:57 (run_id=r_858637b203)
  - pid=17748 at 08:23:21 (run_id=r_69acd77319)
  - pid=18480 at 08:26:25 (run_id=r_583313bb10)
- **Zero stdout or stderr reader log entries for ANY of the three Kiro processes**
- Complete UI unresponsiveness — could not switch chats or workspaces
- Had to force-restart the app

### Log Evidence from `incident.log`

**Before the freeze - Codex was working normally:**
```
2026-12-27 08:01:49 INFO Starting Codex app-server: model=gpt-6-luna, cwd=C:\Users\nahid\delta\ms1\Terminal_TUI
2026-12-27 08:01:49 INFO Codex app-server process spawned: pid=3604, run_id=r_81ed52a20b
2026-12-27 08:01:49 INFO Codex stdout reader started for run_id=r_81ed52a20b, pid=3604
2026-12-27 08:02:09 INFO Codex stdout reader finished for run_id=r_81ed52a20b

2026-12-27 08:03:17 INFO Starting Codex app-server: model=gpt-6-luna
2026-12-27 08:03:17 INFO Codex app-server process spawned: pid=19012, run_id=r_76d24375a1
2026-12-27 08:03:17 INFO Codex stdout reader started for run_id=r_76d24375a1, pid=19012
2026-12-27 08:03:33 INFO Codex stdout reader finished for run_id=r_76d24375a1

[More Codex sessions at 08:14:02, 08:18:58, 08:19:16 - all with complete reader logs]
```

**Then user switched workspaces and the freeze began:**
```
2026-12-27 08:21:42,535 INFO Starting terminal session: project=Terminal TUI, pane=main
2026-12-27 08:21:42,550 INFO terminal_shell_started workspace='Terminal TUI' pane='main' pid=14912
2026-12-27 08:21:42,551 INFO Terminal session started successfully: project=Terminal TUI, pane=main, pid=14912

2026-12-27 08:21:57,439 INFO Starting Kiro ACP: model=claude-sonnet-4.5
2026-12-27 08:21:57,441 INFO Kiro ACP process spawned: pid=14612, run_id=r_858637b203
❌ NO READER LOGS

2026-12-27 08:23:21,900 INFO Starting Kiro ACP: model=claude-sonnet-4.5
2026-12-27 08:23:21,904 INFO Kiro ACP process spawned: pid=17748, run_id=r_69acd77319
❌ NO READER LOGS

2026-12-27 08:26:25,334 INFO Starting Kiro ACP: model=claude-sonnet-4.5
2026-12-27 08:26:25,338 INFO Kiro ACP process spawned: pid=18480, run_id=r_583313bb10
❌ NO READER LOGS

[NO MORE LOG ENTRIES - APP FROZE HERE]
```

### Technical Details

#### Missing Kiro Reader Logging
Unlike Codex (which had comprehensive logging after the 2026-12-26 fix), Kiro's stdout and stderr reader threads had **no logging at all**. This meant:
- Could not confirm whether readers started
- Could not detect if readers crashed with exceptions
- Could not see when readers finished or hung

#### Diagnosis from Logs

**Key Observations:**

1. ✅ **Codex was working perfectly** - Multiple Codex sessions between 08:01-08:19, all with complete reader logs
2. ✅ **Terminal session started successfully** (3 log entries confirm this at 08:21:42)
3. ✅ **Three Kiro processes spawned** (08:21:57, 08:23:21, 08:26:25)
4. ❌ **Zero reader logs for ANY Kiro process** — unlike Codex which always logged readers
5. ⏱️ **User retried Kiro 3 times** - 1m24s gap, then 3m4s gap between spawns
6. 🔴 **App froze completely** — no further log entries after third Kiro spawn

**Critical Pattern: Multiple Kiro Spawns**

The fact that **three Kiro processes spawned** with no reader logs suggests:
- User tried to start Kiro (first spawn at 08:21:57)
- UI froze or was unresponsive
- User clicked/retried (second spawn at 08:23:21)
- Still frozen, tried again (third spawn at 08:26:25)
- Complete freeze after third attempt

This is consistent with the UI being partially responsive (could click to start Kiro) but completely hung (Kiro never actually started).

#### Why This Matters

The absence of reader logs for **all three Kiro processes** means one of these scenarios happened:

**Scenario A: Reader Thread Spawn Failure**
- `threading.Thread(target=read_stdout, daemon=True).start()` failed silently
- Threads never started, so no log entry
- Process is spawned but output is never consumed → pipes fill → process hangs

**Scenario B: Immediate Reader Crash (Before First Log)**
- Readers started but crashed **before** they could log "started"
- Exception in thread initialization (e.g., `assert proc.stdout` failed)
- No exception logged because no try/except wrapper yet

**Scenario C: Kiro CLI Process Zombie**
- Kiro CLI spawned but failed to initialize (never output anything)
- Readers started and are hung waiting for first line from `proc.stdout`
- No "started" log because logger call was **after** the blocking `for line in proc.stdout` loop

**Most Likely: Scenario C** because:
- Codex (same code pattern) worked fine just minutes before
- Thread spawn infrastructure is working (Codex uses it)
- Three separate Kiro processes all had the same behavior
- Kiro CLI has different initialization path than Codex CLI

**Why Codex Worked but Kiro Didn't:**
- Different CLI tools (`codex` vs `kiro-cli acp`)
- Different initialization requirements
- Different authentication/config paths
- Kiro might be waiting for auth or config that never completes

### The Fix (2026-12-27)

Added comprehensive logging to **Kiro's** stdout and stderr readers:

```python
def read_stdout() -> None:
    _incident_logger.info(f"Kiro ACP stdout reader started for run_id={run_id}, pid={proc.pid}")
    try:
        assert proc.stdout
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                msg_queue.put(json.loads(line))
            except json.JSONDecodeError:
                continue
    except Exception as e:
        _incident_logger.error(f"Kiro ACP stdout reader exception for run_id={run_id}: {e}")
    finally:
        msg_queue.put(None)
        _incident_logger.info(f"Kiro ACP stdout reader finished for run_id={run_id}")

def read_stderr() -> None:
    _incident_logger.info(f"Kiro ACP stderr reader started for run_id={run_id}, pid={proc.pid}")
    try:
        assert proc.stderr
        for line in proc.stderr:
            if len(stderr_buf) < 40:
                stderr_buf.append(line.rstrip())
    except Exception as e:
        _incident_logger.error(f"Kiro ACP stderr reader exception for run_id={run_id}: {e}")
    finally:
        _incident_logger.info(f"Kiro ACP stderr reader finished for run_id={run_id}")
```

Also added the same logging to **Pi agent readers**, which had the same gap.

### Expected Future Behavior

If this freeze happens again, `incident.log` will now show:
1. **If readers start successfully:** "Kiro ACP stdout reader started" and "Kiro ACP stderr reader started"
2. **If readers crash:** "Kiro ACP stdout reader exception for run_id=... : [exception details]"
3. **If readers hang:** No "finished" log after "started" log
4. **If Kiro CLI never outputs:** "started" log but hung waiting on `for line in proc.stdout`

This will immediately pinpoint whether the freeze is:
- **Backend issue:** Reader thread crash or hang
- **Kiro CLI issue:** Process spawn succeeded but CLI never initialized
- **Frontend issue:** Backend logged everything normally but UI didn't update

---

## Summary of All Fixes

### Code Changes Made
1. ✅ **Terminal session lock release** (2026-12-26) - Lock released before slow PTY init
2. ✅ **Codex reader logging** (2026-12-26) - Full logging for Codex stdout/stderr readers
3. ✅ **Kiro reader logging** (2026-12-27) - Full logging for Kiro stdout/stderr readers
4. ✅ **Pi reader logging** (2026-12-27) - Full logging for Pi stdout/stderr readers

### Diagnostic Tools Added
- **incident.log file** - Persistent log file for critical events:
  - Terminal session start/success/failure
  - Agent process spawn attempts
  - Reader thread lifecycle (start/exception/finish)
  - Lock contention warnings

### What to Share When Freeze Happens Again

1. **The `incident.log` file** (located at: `C:\Users\nahid\delta\ms1\Terminal_TUI\incident.log`)
2. **Exact time** of the freeze
3. **What you were doing** (workspace switch, agent start, etc.)
4. **Screenshots** of the frozen UI
5. **Browser console logs** (F12 → Console tab)

The log will now reveal:
- Whether terminal sessions are starting
- Whether agent processes are spawning
- Whether reader threads are starting, crashing, or hanging
- Exact timing and sequence of events leading to the freeze

---

## Next Steps If Issue Persists

If freezes continue even with full logging:

1. **Check incident.log for new patterns:**
   - Are readers starting but not finishing? → Hung waiting for agent output
   - Are readers crashing with exceptions? → Fix the exception
   - Are processes spawning but no readers at all? → Thread spawn failure
   - Are logs completely normal? → Frontend rendering issue

2. **Potential additional fixes:**
   - Add timeout to reader threads (kill process if no output for X seconds)
   - Add frontend timeout (show error if backend doesn't respond in Y seconds)
   - Add process health checks (verify agent process is actually running)
   - Add lock timeout warnings (log if lock held for more than Z seconds)

3. **Windows-specific issues to investigate:**
   - WinPTY initialization hanging
   - Windows process spawn delays
   - Antivirus interference with subprocess creation
   - Windows pipe buffering issues

