import type { EntityGraph } from "../graphData";
import { Atlas } from "./Atlas";
export function ExplorerCanvas({
  data,
  map,
  onFullscreen,
  selected,
  onSelect,
  onSelectEdge,
  onClear,
  resetKey,
}: {
  data: EntityGraph;
  map: { all: boolean; light: boolean; query: string; edgeId?: string };
  onFullscreen?: () => void;
  selected: string;
  onSelect: (id: string) => void;
  onClear?: () => void;
  onSelectEdge?: (id: string) => void;
  scope?: string;
  resetKey?: number;
}) {
  return (
    <Atlas
      points={data.nodes}
      map={map}
      onFullscreen={onFullscreen}
      lines={data.edges.map((e, i) => ({ ...e, id: "edge-" + i }))}
      selected={selected}
      onSelect={onSelect}
      onClear={onClear}
      onLine={onSelectEdge}
      resetKey={resetKey}
    />
  );
}
