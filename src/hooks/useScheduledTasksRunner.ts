import { useEffect, useRef } from 'react';
import { executeScheduledTaskOnce, loadScheduledTasks } from '../services/browserVaultService';
import { getCronMinuteKey, matchesCronAtDate } from '../shared/cronMatcher';
import { toast } from '../stores/useToastStore';

// বাংলা মন্তব্য: সক্রিয় সিডিউলড টাস্কগুলো প্রতি ৩০ সেকেন্ডে যাচাই করে সময়মতো চালায়।
export function useScheduledTasksRunner(isGuest: boolean, runHistoryToastTitle: string): void {
  const lastCronMinuteByTaskRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (isGuest) return;
    const tickSchedules = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = new Date();
      const minuteKey = getCronMinuteKey(now);
      const tasks = loadScheduledTasks();
      for (const task of tasks) {
        if (!task.enabled || !task.cronExpression) continue;
        if (lastCronMinuteByTaskRef.current.get(task.id) === minuteKey) continue;
        if (matchesCronAtDate(task.cronExpression, now)) {
          lastCronMinuteByTaskRef.current.set(task.id, minuteKey);
          void executeScheduledTaskOnce(task).then((res) => {
            window.dispatchEvent(new CustomEvent('supremeai-schedules-updated'));
            toast.info(runHistoryToastTitle, `${task.title}: ${res.summary}`);
          });
        }
      }
    };
    const timer = window.setInterval(tickSchedules, 30000);
    return () => window.clearInterval(timer);
  }, [isGuest, runHistoryToastTitle]);
}
