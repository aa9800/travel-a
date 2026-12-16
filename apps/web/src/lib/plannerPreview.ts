import type { PlannerStop } from "@travel/shared";

export function reorderStops(stops: PlannerStop[], draggedId: string, targetId: string) {
  const current = [...stops];
  const draggedIndex = current.findIndex((stop) => stop.id === draggedId);
  const targetIndex = current.findIndex((stop) => stop.id === targetId);

  if (draggedIndex === -1 || targetIndex === -1 || draggedIndex === targetIndex) {
    return stops;
  }

  const [draggedStop] = current.splice(draggedIndex, 1);
  current.splice(targetIndex, 0, draggedStop);
  return current;
}
