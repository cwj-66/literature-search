import { networkRelation } from "../relationLayout";
import { useState } from "react";
import { Button, Drawer } from "antd";
import type { PaperNetwork } from "../types";
import { Atlas, SavePaper } from "./Atlas";
export function RelationGraph({ data, onOpen }: { data: PaperNetwork; onOpen: (id: string) => void }) {
  const [id, select] = useState("");
  const [year, filter] = useState("");
  const nodes = data.nodes.filter((n) => n.center || !year || String(n.year) === year);
  const ids = new Set(nodes.map((n) => n.id));
  const lines = data.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e, i) => ({
      ...e,
      id: String(i),
      relation: networkRelation(e),
    }));
  const node = nodes.find((n) => n.id === id);
  return (
    <div className="network-canvas">
      <select
        aria-label="候选年份"
        value={year}
        onChange={(e) => {
          filter(e.target.value);
          select("");
        }}
      >
        <option value="">全部年份</option>
        {[...new Set(data.nodes.flatMap((n) => (n.year ? [n.year] : [])))]
          .sort((a, b) => b - a)
          .map((y) => (
            <option key={y}>{y}</option>
          ))}
      </select>
      <Atlas
        points={nodes.map((n) => ({ ...n, label: n.title, kind: "paper" }))}
        lines={lines}
        selected={id}
        onSelect={select}
      />
      <Drawer title="论文详情" open={!!node} onClose={() => select("")}>
        {node && (
          <>
            <h2>{node.title}</h2>
            <p>{node.year || "年份未知"}</p>
            <Button type="primary" onClick={() => onOpen(id)}>
              打开论文
            </Button>{" "}
            {!node.center && <SavePaper key={id} id={id} snapshot={{ title: node.title, year: node.year }} />}
            {lines
              .filter((l) => [l.source, l.target].includes(id))
              .map((l) => (
                <p key={l.id}>
                  {l.relation === "cites"
                    ? l.source === id
                      ? "引用了"
                      : "被引自"
                    : l.relation === "similar"
                      ? "语义相似"
                      : l.label}{" "}
                  · {nodes.find((n) => n.id === (l.source === id ? l.target : l.source))?.title}
                </p>
              ))}
          </>
        )}
      </Drawer>
    </div>
  );
}
