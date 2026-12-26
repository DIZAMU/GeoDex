// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMPIRE_CAPITALS, relatedEmpires, spanOnAxis } from "./empires";

type E = { id: string; kind: string; countries: string[]; period: [number, number] };
const empires = (JSON.parse(readFileSync("data/history.json", "utf8")).entities as E[]).filter(
  (e) => e.kind === "empire",
);
const byId = (id: string) => empires.find((e) => e.id === id) as E;
const ids = (id: string) => relatedEmpires(byId(id), empires).map((e) => e.id);

describe("related empires", () => {
  it("puts the empires around the eastern Mediterranean in order", () => {
    // Achaemenid, Roman, Byzantine, Ottoman.
    expect(ids("Q12560")).toEqual(["Q389688", "Q2277", "Q12544", "Q12560"]);
    expect(ids("Q2277")).toEqual(["Q389688", "Q2277", "Q12544", "Q31929", "Q12560"]);
  });

  it("links the West African empires and the two Chinese dynasties", () => {
    expect(ids("Q202687")).toEqual(["Q206789", "Q184536", "Q202687"]);
    expect(ids("Q8733")).toContain("Q7209");
  });

  it("links an empire to the one that conquered it, and leaves a lone one on its own", () => {
    expect(ids("Q2608489")).toEqual(["Q2608489", "Q80702"]);
    expect(ids("Q201705")).toEqual(["Q201705"]);
  });

  it("places a period on an axis", () => {
    expect(spanOnAxis([0, 50], 0, 100)).toEqual({ left: 0, width: 0.5 });
    expect(spanOnAxis([-27, 476], -550, 1922).left).toBeCloseTo(523 / 2472);
  });

  it("names a capital for every empire but Mali", () => {
    const missing = empires.filter((e) => !EMPIRE_CAPITALS[e.id]).map((e) => e.id);
    expect(missing).toEqual(["Q184536"]);
  });
});
