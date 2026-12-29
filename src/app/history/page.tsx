import { TaskList } from '@/components/task-list';

export const dynamic = 'force-dynamic';

export default function HistoryPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">Download history</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Completed, failed and cancelled tasks with retry actions. Search, clear or re-run anything.
        </p>
        <p className="mt-2 max-w-2xl rounded-xl border border-slate-200/70 px-3 py-2 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
          No database is used. Finished downloads are kept in this browser (localStorage) so your history follows you;
          tasks still running live in the server process memory and disappear if that instance restarts.
        </p>
      </div>
      <TaskList variant="history" limit={60} />
    </div>
  );
}
