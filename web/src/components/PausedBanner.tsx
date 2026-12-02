import { useStatus } from "../lib/data";

/** Says plainly that nothing is running. The timestamp is the one on data/latest.json, the last run that was recorded. */
export function PausedBanner() {
  const status = useStatus();
  const p = status.data?.agent_paused;
  if (!p) return null;
  const m = p.manual_runs;
  return (
    <div className="notice warn" role="status">
      <b>{p.message}</b> Last scheduled run: {p.last_run.slice(0, 16).replace("T", " ")} UTC. Nothing runs on a schedule.{m ? ` ${m.note}` : " The numbers on this site are the recorded snapshot; nothing new is being bought."}
    </div>
  );
}
