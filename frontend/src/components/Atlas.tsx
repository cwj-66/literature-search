import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph, { type ForceGraphMethods, type NodeObject, type LinkObject } from "react-force-graph-2d";
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from "d3-force";
import {
  AimOutlined,
  PlusOutlined,
  MinusOutlined,
  FullscreenOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button, Empty, Select } from "antd";
import { importPaper, type ImportSnapshot } from "../api";
import type { Paper } from "../types";
import { bounds, separated, mapLayout, mapCurves, type Mark } from "../knowledgeMap";
import { paintMark, palette, paintRow } from "../mapPaint";
import { glassMenuProps } from "../glass/Glass";
import { tokens } from "../theme";
import { KIND_LABEL, RELATIONS, type EntityKind } from "../graphData";

export function SavePaper({ id, snapshot, onSaved }: { id: string; snapshot?: ImportSnapshot; onSaved?: (paper: Paper) => void }) {
  const [state, set] = useState("");
  async function save() {
    set("busy");
    try {
      const result = await importPaper(id, snapshot);
      onSaved?.(result.paper);
      set("saved");
    } catch (e) {
      set("error");
    }
  }
  return (
    <Button loading={state === "busy"} disabled={state === "saved"} onClick={save}>
      {state === "saved" ? "已入库" : state === "error" ? "入库失败，重试" : "加入文献库"}
    </Button>
  );
}
export type Point = {
  id: string;
  label: string;
  kind: EntityKind;
  year?: number | null;
  center?: boolean;
  color?: string;
  ordinal?: number;
};
type LineStyle = { color: string; dash: number[]; width: number };
export type Line = { id: string; source: string; target: string; relation: string };
type Dot = NodeObject<Point & { r: number; ink: string; alpha: number; mark?: Mark; rowWidth?: number }>;
type Arc = LinkObject<Dot, { id: string; relation: string; bend: number }>;
const colors = { paper: "#2b5a85", author: "#9aa3a9", keyword: "#4f8a7d", venue: "#b07a2a" };
const radii = { paper: 10, keyword: 5, author: 4, venue: 6 };
const styles: Record<string, [string, number[], number]> = {
  cites: ["#14232b", [], 140],
  similar: ["#2b5a85", [5, 4], 89],
  keyword: ["#14232b", [], 31],
  indirect: ["#14232b", [6, 4], 31],
};
function layout(points: Point[], lines: Line[], portrait: boolean) {
  const ids = new Set(points.map((n) => n.id));
  lines = lines.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const nodes: Dot[] = points.map((n) => ({
    ...n,
    ink: n.color || colors[n.kind],
    alpha: 1,
    r: n.center ? 16 : radii[n.kind],
  }));
  const links = lines.map((l) => ({
    ...l,
    bend:
      l.relation === "similar"
        ? 0.21
        : l.relation === "keyword"
          ? -0.23
          : l.relation === "indirect"
            ? 0.4
            : 0,
  }));
  // Lay out copies only. The force engine replaces endpoint IDs with node objects.
  forceSimulation(nodes)
    .stop()
    .force(
      "link",
      forceLink<Dot, Line>(links)
        .id((n) => n.id!)
        .distance((e) => (styles[e.relation] ? 150 : 76)),
    )
    .force("charge", forceManyBody().strength(-420))
    .force("x", forceX().strength(0.045))
    .force("y", forceY().strength(0.155))
    .force(
      "collision",
      forceCollide<Dot>((n) => n.r + 17),
    )
    .tick(130);
  // Rotate the long axis into the available space on narrow screens.
  if (portrait) for (const n of nodes) [n.x, n.y] = [n.y, -n.x!];
  return { nodes, links: links as Arc[] };
}

// A short recommendation set reads left to right. Order the right-hand
// column by the average position of its actual owners, including shared papers.
function columns(points: Point[], lines: Line[], width: number, height: number) {
  const seeds = points.filter((n) => n.center).sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
  const related = points.filter((n) => !n.center);
  if (
    width < 660 ||
    !seeds.length ||
    !related.length ||
    height / seeds.length < 76 ||
    height / related.length < 46
  )
    return;
  const owners = new Map(related.map((n) => [n.id, new Set<number>()]));
  for (const line of lines) {
    const a = seeds.findIndex((n) => n.id === line.source);
    const b = seeds.findIndex((n) => n.id === line.target);
    if (a < 0 && b >= 0) owners.get(line.source)?.add(b);
    else if (b < 0 && a >= 0) owners.get(line.target)?.add(a);
    else if (a < 0) return; // Links among related papers need the free layout.
  }
  const rank = (n: Point) => {
    const ranks = [...owners.get(n.id)!];
    return ranks.reduce((sum, v) => sum + v, 0) / Math.max(1, ranks.length);
  };
  related.sort((a, b) => rank(a) - rank(b));
  const nodes = [seeds, related].flatMap((group, i) => {
    const spacing = Math.min(height / group.length, i ? 104 : 200);
    const x = (i ? 0.09 : -0.11) * width;
    return group.map((n, j): Dot => ({
      ...n,
      ink: n.color || colors.paper,
      alpha: 1,
      r: i ? 7 : 15,
      x,
      y: (j - (group.length - 1) / 2) * spacing,
      rowWidth: Math.min(536, width / 2 - Math.abs(x) - 54),
    }));
  });
  // Align each seed with the middle of its group when this leaves all titles clear.
  const centers = seeds.map((_, i) => {
    const ys = nodes.filter((n) => owners.get(n.id)?.has(i)).map((n) => n.y!);
    return ys.length ? (ys[0] + ys.at(-1)!) / 2 : nodes[i].y!;
  });
  if (centers.every((y, i) => Math.abs(y) <= height / 2 - 34 && (!i || y - centers[i - 1] >= 76))) {
    centers.forEach((y, i) => {
      nodes[i].y = y;
    });
  }
  // Two seeds stand in one column, so a line between them bows into the gap on their right.
  const order = new Map(seeds.map((n, i) => [n.id, i]));
  const bend = (l: Line) => {
    const a = order.get(l.source), b = order.get(l.target);
    return a === undefined || b === undefined ? 0 : (b > a ? 0.45 : -0.45) / Math.max(1, Math.abs(b - a) - 0.5);
  };
  return { nodes, links: lines.map((l) => ({ ...l, bend: bend(l) })) as Arc[] };
}

export function Atlas({
  points,
  lines,
  selected,
  onSelect,
  onLine,
  lineStyles,
  map,
  onClear,
  onFullscreen,
  resetKey,
}: {
  points: Point[];
  lines: Line[];
  selected?: string;
  onSelect: (id: string) => void;
  onLine?: (id: string) => void;
  map?: { all: boolean; light: boolean; query: string; edgeId?: string };
  lineStyles?: Record<string, LineStyle>;
  onClear?: () => void;
  onFullscreen?: () => void;
  resetKey?: number;
}) {
  const box = useRef<HTMLDivElement>(null),
    api = useRef<ForceGraphMethods<Dot, Arc>>();
  const [revision, reset] = useState(0);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState("");
  const [traced, setTraced] = useState("");
  const delay = useRef<number>();
  function trace(edge?: Arc | null) {
    window.clearTimeout(delay.current);
    // force-graph can replay the last hit after a camera or size change.
    // Never let an old hover cover the filters once the pointer left the canvas.
    if (!edge || !box.current?.querySelector("canvas:hover")) {
      setTraced("");
      return;
    }
    delay.current = window.setTimeout(() => {
      if (box.current?.querySelector("canvas:hover")) setTraced(edge.id);
    }, 125);
  }
  const traceId = traced || map?.edgeId;
  const path = map && !hover && traceId ? lines.find((l) => l.id === traceId) : undefined;
  const [fading, setFading] = useState(false);
  const focus = path ? "" : hover || (points.some((n) => n.id === selected) ? selected : "") || "";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scale = useRef(1);
  // Selection updates URL parameters. Keep the camera and dragged positions on unchanged data.
  const key = JSON.stringify(
    [points, lines],
    ["id", "label", "kind", "year", "center", "color", "ordinal", "source", "target", "relation"],
  );
  const portrait = size.width < size.height;
  const fixed = Boolean(map || lineStyles);
  const mapWidth = fixed && size.width,
    mapHeight = fixed && size.height;
  const anchor = map && !map.all ? selected : undefined;
  const graph = useMemo(() => {
    if (!map)
      return (
        (lineStyles && columns(points, lines, size.width, size.height)) ?? layout(points, lines, portrait)
      );
    const { marks, edges } = mapLayout(points, lines, size.width, size.height, map.all, anchor, map.query);
    const nodes: Dot[] = points.flatMap((n) => {
      const mark = marks.get(n.id);
      return mark
        ? [{ ...n, mark, x: mark.x, y: mark.y, r: mark.size / 2, ink: colors[n.kind], alpha: 1 }]
        : [];
    });
    // force-graph mutates endpoints in place. Never pass through original edges.
    const bends = mapCurves(marks, edges, size.width, size.height);
    const links: Arc[] = edges.map((e) => ({ ...e, bend: bends.get(e) ?? 0 }));
    return { nodes, links };
  }, [key, resetKey, revision, portrait, mapWidth, mapHeight, map?.all, map?.query, anchor]);
  useEffect(() => {
    if (reduced) return;
    setFading(true);
    const timer = setTimeout(() => setFading(false), 220);
    return () => clearTimeout(timer);
  }, [focus, path?.id, reduced, graph]);
  const fitted = useRef<typeof graph>();
  const inColumns = Boolean(graph.nodes[0]?.rowWidth);
  const ready = map
    ? graph.nodes.length > 0
    : points.filter((p) => p.kind === "paper").length >= 2 && graph.links.length > 0;
  const hovered = graph.nodes.find((n) => n.id === hover);
  const near = new Set(path ? [path.source, path.target] : [focus]);
  for (const l of lines)
    if (l.source === focus || l.target === focus) {
      near.add(l.source);
      near.add(l.target);
    }
  const fit = (duration = 120) => {
    const ms = reduced ? 0 : duration;
    if (map || inColumns) {
      api.current?.zoom(1, ms);
      api.current?.centerAt(0, 0, ms);
    } else api.current?.zoomToFit(ms, Math.min(48, size.width * 0.12));
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([e]) =>
      resize({ width: Math.floor(e.contentRect.width), height: Math.floor(e.contentRect.height) }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setHover("");
    trace(null);
    const t = requestAnimationFrame(() => fit(0));
    return () => {
      cancelAnimationFrame(t);
      window.clearTimeout(delay.current);
    };
  }, [graph, size]);
  function zoom(factor: number) {
    const fg = api.current;
    if (fg) fg.zoom(fg.zoom() * factor, reduced ? 0 : 110);
  }
  function opacity(n: Dot) {
    const target = (!focus && !path) || near.has(n.id) ? 1 : path ? 0.33 : map ? 0.19 : 0.12;
    n.alpha += (target - n.alpha) * (reduced ? 1 : 0.24);
    return n.alpha;
  }
  function screenRadius(n: Dot) {
    return n.r * (size.width < 500 ? 0.72 : 1);
  }
  function dot(n: Dot, c: CanvasRenderingContext2D, k: number, hit?: string) {
    const r = screenRadius(n) / k;
    c.save();
    c.translate(n.x!, n.y!);
    if (n.mark && map) {
      if (!hit) c.globalAlpha = opacity(n);
      paintMark(c, n.mark, n.kind, n.label, k, map.light, path ? near.has(n.id) : n.id === focus, hit);
      c.restore();
      return;
    }
    function circle(radius: number, color: string) {
      c.beginPath();
      c.arc(0, 0, radius, 0, Math.PI * 2);
      c.fillStyle = color;
      c.fill();
    }
    if (n.rowWidth) {
      c.save();
      c.scale(1 / Math.max(1, k), 1 / Math.max(1, k));
      if (!hit) c.globalAlpha = n.alpha;
      paintRow(c, n.label, !!n.center, n.rowWidth, n.ink, hit);
      c.restore();
    }
    if (hit) circle(Math.max(r + 3 / k, 10 / k), hit);
    else {
      c.globalAlpha = opacity(n);
      if (n.id === hover || n.id === selected || n.center) {
        circle(r + 7 / k, n.ink + "22");
        circle(r + 3 / k, n.ink);
      }
      circle(r + 2 / k, "#fff");
      if (n.kind === "venue") {
        c.rotate(Math.PI / 4);
        c.fillStyle = n.ink;
        const side = r * Math.SQRT2;
        c.fillRect(-side / 2, -side / 2, side, side);
      } else {
        circle(r, n.ink);
        if (n.kind === "author") circle(r * 0.6, "#fff");
        if (n.ordinal) {
          c.font = `600 ${r * 0.95}px ${tokens.fonts.ui}`;
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.fillStyle = "#fff";
          c.fillText(String(n.ordinal), 0, 0);
        }
      }
    }
    c.restore();
  }
  // Use viewport pixels for glyphs, collision boxes and the margins at every zoom level.
  function labels(c: CanvasRenderingContext2D, k: number) {
    const fg = api.current;
    if (!fg) return;
    c.save();
    c.scale(1 / k, 1 / k);
    const origin = fg.screen2GraphCoords(0, 0);
    c.translate(origin.x * k, origin.y * k);
    const items = graph.nodes.map((n) => ({
      ...fg.graph2ScreenCoords(n.x!, n.y!),
      n,
      r: screenRadius(n) + (portrait ? 1 : 5),
      rank:
        n.id === hover
          ? 100
          : n.id === selected
            ? 90
            : n.center
              ? 85
              : n.kind === "paper"
                ? 80
                : near.has(n.id)
                  ? 70
                  : n.r,
    }));
    const boxes = items.map(({ n, x, y, r }) => {
      if (!n.mark) return [x - r, y - r, x + r, y + r];
      const m = bounds({ ...n.mark, x: 0, y: 0 });
      const scale = Math.min(k, 1.25);
      return [x + m.left * scale, y + m.top * scale, x + m.right * scale, y + m.bottom * scale];
    });
    // Keep labels clear of the recommendation arcs. Sample their quadratic paths
    // in screen coordinates, and relax this preference before hiding a title.
    const arcPoints: number[][] = [];
    if (lineStyles && graph.links.length <= 80) {
      const positions = new Map(items.map((item) => [item.n.id, item]));
      for (const edge of graph.links) {
        const a = positions.get((edge.source as Dot).id),
          b = positions.get((edge.target as Dot).id);
        if (!a || !b) continue;
        const dx = b.x - a.x,
          dy = b.y - a.y;
        for (let i = 1; i < 24; i++) {
          const t = i / 24,
            bend = 2 * t * (1 - t) * edge.bend;
          arcPoints.push([a.x + t * dx + bend * dy, a.y + t * dy - bend * dx]);
        }
      }
    }
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.lineWidth = 4;
    const paper = map ? palette(map.light).surface : "#fff";
    c.strokeStyle = paper;
    for (const { n, x, y, r } of items.sort((a, b) => b.rank - a.rank)) {
      if (x < 0 || y < 0 || x > size.width || y > size.height) continue;
      // Small dots only receive a caption when it can fit between fixed titles.
      if (map && (n.mark?.rows || (k < 1.4 && !near.has(n.id)))) continue;
      const main = n.kind === "paper";
      if (!main && (focus || path ? !near.has(n.id) : k < 1.4)) continue;
      c.font = main ? `600 13px ${tokens.fonts.ui}` : `12px ${tokens.fonts.ui}`;
      if (lineStyles && !n.center) c.font = `13px ${tokens.fonts.ui}`;
      const chars = Array.from(n.label);
      // Only use distant callouts when a paper has no room beside its node.
      const compact = size.width < 500;
      if (compact && main) c.font = `600 11px ${tokens.fonts.ui}`;
      const limits = main ? (compact ? [14, 10, 8] : [24, 19, 14, 10]) : [42];
      candidate: for (const limit of limits) {
        let s = chars.slice(0, limit).join("");
        const max = Math.min(size.width * 0.54, main ? (size.width < 500 ? 104 : 195) : 118);
        while (s.length && c.measureText(s + "…").width > max) s = Array.from(s).slice(0, -1).join("");
        if (s !== n.label) s += "…";
        const w = c.measureText(s).width;
        const left = Math.max(7, Math.min(size.width - w - 7, x - w / 2));
        const candidates = [
          [left, y + r + 13],
          [left, y - r - 13],
          [x + r + 8, y],
          [x - r - w - 8, y],
          [x - 8, y + r + 12],
          [x - w + 8, y + r + 12],
          [x - 8, y - r - 12],
          [x - w + 8, y - r - 12],
          [left, y + r + 25],
          [left, y - r - 25],
          [x + r + 6, y + 15],
          [x - r - w - 6, y - 15],
        ];
        if (main && limit === limits[limits.length - 1]) {
          for (let d = 35; d <= 155; d += 10) {
            for (let step = 0; step < 16; step++) {
              const angle = (step * Math.PI) / 8;
              candidates.push([x + Math.cos(angle) * d - w / 2, y + Math.sin(angle) * d]);
            }
          }
        }
        for (const [a, b] of candidates) {
          if (
            limit !== limits[limits.length - 1] &&
            arcPoints.some(([x, y]) => x > a - 4 && x < a + w + 4 && Math.abs(y - b) < 11)
          )
            continue;
          if (
            a < 6 ||
            b < 12 ||
            a + w > size.width - 6 ||
            b > size.height - 12 ||
            boxes.some(([l, t, h, d]) => a - 5 < h && a + w + 5 > l && b - 10 < d && b + 10 > t)
          )
            continue;
          boxes.push([a - 4, b - 10, a + w + 4, b + 10]);
          c.globalAlpha = n.alpha;
          const end = Math.max(a, Math.min(a + w, x));
          const distance = Math.hypot(end - x, b - y);
          if (main && distance > r + 26) {
            c.save();
            c.lineWidth = 0.8;
            c.strokeStyle = "#81949d";
            c.beginPath();
            c.moveTo(x + ((end - x) * r) / distance, y + ((b - y) * r) / distance);
            c.lineTo(end, b);
            c.stroke();
            c.restore();
          }
          c.fillStyle = paper;
          c.fillRect(a - 3, b - 8, w + 6, 16);
          c.fillStyle = map ? palette(map.light)[n.kind] : n.center ? n.ink : main ? "#1d344f" : "#364a50";
          c.strokeText(s, a, b);
          c.fillText(s, a, b);
          break candidate;
        }
      }
    }
    c.restore();
  }
  return (
    <div
      className="atlas"
      ref={box}
      onPointerOut={(event) => {
        if (map && event.target instanceof HTMLCanvasElement) {
          setHover("");
          trace(null);
        }
      }}
      onMouseLeave={() => {
        setHover("");
        trace(null);
      }}
    >
      {!ready ? (
        <Empty
          description={
            map
              ? "当前没有可显示的节点"
              : points.filter((p) => p.kind === "paper").length < 2
                ? "至少需要两篇论文才能展示关系图"
                : "当前范围内没有可展示的关系"
          }
        />
      ) : (
        <>
          {size.width > 0 && size.height > 0 && (
            <ForceGraph<Dot, Arc>
              ref={api}
              {...size}
              graphData={graph}
              cooldownTicks={0}
              onEngineStop={() => {
                // The engine applies its own node-count zoom after mounting.
                // Fit once after that step, never on subsequent drags.
                if (fitted.current !== graph) {
                  fitted.current = graph;
                  fit(0);
                }
              }}
              onNodeDragEnd={(n, offset) => {
                if (n.rowWidth) {
                  const outside =
                    Math.abs(n.x!) + n.rowWidth + 32 > size.width / 2 ||
                    Math.abs(n.y!) + (n.center ? 34 : 20) > size.height / 2;
                  const overlaps = graph.nodes.some(
                    (other) =>
                      n !== other &&
                      (n.center === other.center
                        ? Math.abs(n.y! - other.y!) < (n.center ? 70 : 42)
                        : (n.x! - other.x!) * (n.center ? -1 : 1) < 64),
                  );
                  if (outside || overlaps) {
                    n.x! -= offset.x;
                    n.y! -= offset.y;
                  }
                  return;
                }
                if (!n.mark) return;
                const rect = bounds({ ...n.mark, x: n.x!, y: n.y! });
                const outside =
                  rect.left < -size.width / 2 ||
                  rect.right > size.width / 2 ||
                  rect.top < -size.height / 2 ||
                  rect.bottom > size.height / 2;
                if (
                  outside ||
                  graph.nodes.some(
                    (other) =>
                      other !== n &&
                      other.mark &&
                      !separated(rect, bounds({ ...other.mark, x: other.x!, y: other.y! }), 4),
                  )
                ) {
                  n.x! -= offset.x;
                  n.y! -= offset.y;
                }
              }}
              minZoom={inColumns || map ? 0.65 : 0.05}
              maxZoom={8}
              autoPauseRedraw={!fading}
              onRenderFramePre={(_, k) => {
                scale.current = k;
              }}
              nodeCanvasObject={dot}
              nodeVal={(n) => (n.r / 4) ** 2}
              nodePointerAreaPaint={(n, color, c, k) => dot(n, c, k, color)}
              nodeLabel={() => ""}
              onNodeHover={(n) => setHover(box.current?.querySelector("canvas:hover") ? n?.id || "" : "")}
              onNodeClick={(n) => {
                trace(null);
                onSelect(n.id);
              }}
              onLinkHover={map ? trace : undefined}
              onBackgroundClick={onClear}
              linkCurvature="bend"
              linkWidth={(e) =>
                path?.id === e.id
                  ? 2.8
                  : map
                    ? e.relation === "cites" || (e.target as Dot).mark?.hub
                      ? 1.8
                      : e.relation === "similar"
                        ? 1.25
                        : 1.05
                    : (lineStyles?.[e.relation]?.width ?? (e.relation === "cites" ? 1.5 : 1))
              }
              linkColor={(e) => {
                const a = e.source as Dot,
                  b = e.target as Dot;
                const betweenNeighbors =
                  focus && a.id !== focus && b.id !== focus && near.has(a.id) && near.has(b.id);
                const alpha = betweenNeighbors ? 0.12 : Math.min(a.alpha, b.alpha);
                if (map) {
                  const shades = palette(map.light);
                  const specific = e.relation === "cites" || e.relation === "similar";
                  const trunk = a.mark?.hub || b.mark?.hub;
                  const color = specific
                    ? e.relation === "cites"
                      ? shades.cites
                      : shades.similar
                    : b.kind === "venue"
                      ? shades.venue
                      : shades[b.kind];
                  const strength = path
                    ? path.id === e.id
                      ? 255
                      : 82
                    : focus
                      ? 218
                      : trunk
                        ? 194
                        : e.relation === "cites"
                          ? 214
                          : specific
                            ? 151
                            : b.kind === "venue"
                              ? 82
                              : b.mark?.shared
                                ? 146
                                : 98;
                  return (
                    color +
                    Math.round(alpha * strength)
                      .toString(16)
                      .padStart(2, "0")
                  );
                }
                const stroke = lineStyles?.[e.relation];
                if (stroke)
                  return (
                    stroke.color +
                    Math.round(alpha * 235)
                      .toString(16)
                      .padStart(2, "0")
                  );
                return (
                  (styles[e.relation]?.[0] || "#14232b") +
                  Math.round(alpha * (styles[e.relation]?.[2] ?? 31))
                    .toString(16)
                    .padStart(2, "0")
                );
              }}
              linkLineDash={(e) =>
                (lineStyles?.[e.relation]?.dash ?? styles[e.relation]?.[1] ?? []).map(
                  (d) => d / scale.current,
                )
              }
              linkDirectionalArrowRelPos={0.72}
              linkDirectionalArrowLength={(e) =>
                e.relation === "cites" ? (lineStyles || map ? 12 : 6) / scale.current : 0
              }
              onLinkClick={
                onLine
                  ? (e) => {
                      trace(null);
                      onLine(e.id);
                    }
                  : undefined
              }
              onRenderFramePost={inColumns ? undefined : labels}
            />
          )}
          {path && traced && (
            <div className="atlas-preview" role="tooltip">
              <span>{RELATIONS[path.relation]?.label ?? "关联"}</span>
              <strong>
                {[path.source, path.target]
                  .map((id) => {
                    const node = graph.nodes.find((n) => n.id === id);
                    return node?.mark?.caption ?? node?.label;
                  })
                  .join(path.relation === "cites" ? " → " : "  ·  ")}
              </strong>
            </div>
          )}
          {hovered && (
            <div className="atlas-preview" role="tooltip">
              <span style={{ color: map ? palette(map.light)[hovered.kind] : hovered.ink }}>
                {lineStyles
                  ? hovered.ordinal
                    ? `主论文 ${hovered.ordinal}`
                    : "关联论文"
                  : KIND_LABEL[hovered.kind]}{" "}
                {hovered.year}
                {map &&
                  hovered.kind !== "paper" &&
                  ` · ${points.filter((n) => n.kind === "paper" && near.has(n.id)).length} 篇论文`}
              </span>
              <strong>{hovered.label}</strong>
            </div>
          )}
          <div className="atlas-tools">
            <Select
              {...glassMenuProps}
              classNames={{ popup: { root: "glass-popup graph-options" } }}
              popupMatchSelectWidth={Math.min(405, Math.max(220, size.width - 32))}
              getPopupContainer={(node) => (document.fullscreenElement ? node.parentElement! : document.body)}
              showSearch
              optionFilterProp="label"
              aria-label="定位节点"
              placeholder="定位节点"
              value={null}
              options={points.map((n) => ({ label: n.label, value: n.id }))}
              onChange={(id: string) => {
                const n = graph.nodes.find((n) => n.id === id);
                if (n && (!map || map.all)) api.current?.centerAt(n.x, n.y, reduced ? 0 : 260);
                onSelect(id);
              }}
            />
            <button title="放大" aria-label="放大" onClick={() => zoom(1.3)}>
              <PlusOutlined />
            </button>
            <button title="缩小" aria-label="缩小" onClick={() => zoom(1 / 1.3)}>
              <MinusOutlined />
            </button>
            <button aria-label="居中并适配" title="居中并适配" onClick={() => fit()}>
              <AimOutlined />
            </button>
            <button
              aria-label="重置布局"
              title="重置布局"
              onClick={() => {
                reset((v) => v + 1);
              }}
            >
              <UndoOutlined />
            </button>
            {onFullscreen && (
              <button title="切换全屏" aria-label="全屏" onClick={onFullscreen}>
                <FullscreenOutlined />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
