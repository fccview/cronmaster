# Get Alerted When a Job Fails or Stops Running

With logging enabled, Cr*nMaster shows you what happened when a job ran. It does not tell you when a job failed at
3am, or when it stopped running at all (a broken crontab, a cron daemon that is not running, a host that never came
back after a reboot).

For failures alone, you can add a notification to your own log wrapper (`./data/cron-log-wrapper.sh`, see
[LOGS.md](LOGS.md)). A wrapper only runs when the job runs, though, so it cannot tell you about a run that never
happened. A heartbeat monitor covers both. The job pings a URL when it finishes, and the monitor alerts you when the
ping says it failed, or when no ping arrives on time. No change to Cr*nMaster is needed.

## 1. Create a check

Create a check in any Healthchecks-compatible service, for example
[healthchecks.io](https://healthchecks.io), a self-hosted [Healthchecks](https://github.com/healthchecks/healthchecks)
instance (on a different machine than the jobs it watches, or a host outage silences both), or
[Heartbell](https://heartbell.dev). You get a ping URL such as `https://hc-ping.com/your-uuid`.

- Use the job's cron expression and time zone if the service supports them. A fixed period cannot follow every
  schedule: a weekday job with a one-day period alerts on the weekend.
- Set the grace time longer than the job's longest run. After `/start`, the grace time is how long the job may take
  before the run counts as failed.

## 2. Wrap the job in a script

In **Scripts**, create a script like this and point the cron job at it:

```bash
#!/bin/bash
PING_URL="https://hc-ping.com/your-uuid"
# One lock file per job: a fixed absolute path the job's user can write to
LOCK_FILE="/path/to/locks/backup.lock"

exec 9>"$LOCK_FILE" || exit 1
flock -n 9
lock=$?
if [ "$lock" -eq 1 ]; then echo "Previous run still going, skipped"; exit 0; fi
[ "$lock" -eq 0 ] || exit 1

curl -fsS -m 5 --retry 2 -o /dev/null "$PING_URL/start" || true

/path/to/your/backup.sh 9>&-
rc=$?

curl -fsS -m 5 --retry 2 -o /dev/null "$PING_URL/$rc" || true
exit $rc
```

- `/start` lets the monitor measure how long the job takes and notice a run that hangs.
- `flock` skips a run while the previous one is still going, so a later run's success ping cannot clear a hung run's
  `/start`. A skipped run sends no ping and logs why. Give each job its own lock file, or two jobs block each other.
  Use a fixed path rather than `$HOME`: a crontab can set its own `HOME`, and a manual run from the job list starts
  a login shell, so the two could end up with different lock files.
  If the lock file cannot be opened or `flock` is missing (it comes with util-linux on Linux), the script fails
  instead of running unguarded. `9>&-` keeps background processes started by the job from holding the lock.
- `$PING_URL/$rc` sends the exit code: `0` is a success, anything else is reported as a failure.
- The lock is held through both pings, so a slow monitor adds up to about 20 seconds per ping (`-m 5 --retry 2`).
  That time plus the job's runtime has to fit in the schedule interval, or runs get skipped.
- `|| true` keeps a monitoring outage from failing your job, and `exit $rc` keeps the real exit code, so
  [execution logs](LOGS.md) still mark a failed run as failed.
- The script runs where the job runs, so `curl` has to be installed there.

Treat the ping URL like a password: anyone who has it can send pings to your check. Keep it in the script rather than in the
cron job's command, so it does not show up in the job list. On a host shared with other users, the script file may be
readable by them and the URL shows in `curl`'s arguments while a ping runs; there, read the URL from a file only the
job's user can read (`chmod 600`) and pass it to curl on stdin for both pings, for example
`printf 'url = "%s/%s"\n' "$(cat "$HOME/.ping-url")" "$rc" | curl -fsS -m 5 --retry 2 -o /dev/null -K -`
(with `start` in place of `"$rc"` for the first ping).

## 3. Test it

A new check does not alert until its first ping. Run the job once with its **Run cron job manually** button in
the job list and confirm that the check turns green, send a test notification from the monitoring service, and after
the next scheduled run confirm that a ping arrived: a manual run does not prove that cron runs the job.
