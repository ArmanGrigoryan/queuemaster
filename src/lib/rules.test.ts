import { describe, expect, it } from "vitest";
import { averageMinutes, canRecall, canTransfer, checkMove, estimateWait, isActive, isOpenNow, localParts, mean, minutesBetween, nextSeq, positionAhead, queueFull, throughputPerHour, ticketLabel, validPrefix, validTime } from "./rules";

describe("ticket numbers", () => {
  it("the first ticket of a day is 101 and each next one adds 1", () => {
    expect(nextSeq(null)).toBe(101);
    expect(nextSeq(101)).toBe(102);
    expect(nextSeq(103)).toBe(104);
    expect(ticketLabel("A", 104)).toBe("A104");
    expect(ticketLabel("PB", 101)).toBe("PB101");
  });
  it("prefixes are one or two capital letters", () => {
    expect(validPrefix("A")).toBe(true);
    expect(validPrefix("PB")).toBe(true);
    expect(validPrefix("abc")).toBe(false);
    expect(validPrefix("a")).toBe(false);
    expect(validPrefix("A1")).toBe(false);
    expect(validPrefix("")).toBe(false);
  });
});

describe("ticket state machine", () => {
  it("the normal path: waiting, called, serving, completed", () => {
    expect(checkMove("WAITING", "CALLED")).toBe("OK");
    expect(checkMove("CALLED", "SERVING")).toBe("OK");
    expect(checkMove("SERVING", "COMPLETED")).toBe("OK");
  });
  it("no-shows are skipped; waiting tickets can be cancelled", () => {
    expect(checkMove("CALLED", "SKIPPED")).toBe("OK");
    expect(checkMove("WAITING", "CANCELLED")).toBe("OK");
  });
  it("everything else is refused", () => {
    expect(checkMove("WAITING", "SERVING")).toBe("BAD_TRANSITION");
    expect(checkMove("WAITING", "COMPLETED")).toBe("BAD_TRANSITION");
    expect(checkMove("WAITING", "SKIPPED")).toBe("BAD_TRANSITION");
    expect(checkMove("CALLED", "COMPLETED")).toBe("BAD_TRANSITION");
    expect(checkMove("SERVING", "SKIPPED")).toBe("BAD_TRANSITION");
    expect(checkMove("SERVING", "CANCELLED")).toBe("BAD_TRANSITION");
    for (const s of ["COMPLETED", "SKIPPED", "CANCELLED"] as const) for (const t of ["WAITING", "CALLED", "SERVING", "COMPLETED"] as const) expect(checkMove(s, t)).toBe("BAD_TRANSITION");
  });
  it("transfer, recall and activity", () => {
    expect(canTransfer("WAITING")).toBe(true);
    expect(canTransfer("CALLED")).toBe(true);
    expect(canTransfer("SERVING")).toBe(true);
    expect(canTransfer("COMPLETED")).toBe(false);
    expect(canRecall(1, 3)).toBe(true);
    expect(canRecall(2, 3)).toBe(true);
    expect(canRecall(3, 3)).toBe(false);
    expect(isActive("CALLED")).toBe(true);
    expect(isActive("SKIPPED")).toBe(false);
    expect(queueFull(39, 40)).toBe(false);
    expect(queueFull(40, 40)).toBe(true);
  });
});

describe("waiting estimate", () => {
  it("average of the latest durations, the fallback until there are enough", () => {
    expect(averageMinutes([5, 7], 8)).toBe(8); // fewer than 3 samples
    expect(averageMinutes([5, 7, 9], 8)).toBe(7);
    expect(averageMinutes([0, 0, 0], 8)).toBe(8); // zero durations are ignored
    expect(averageMinutes([100, ...Array.from({ length: 20 }, () => 4)], 8)).toBe(4); // only the last 20 count
  });
  it("estimate = tickets ahead x average, shared by the open counters, rounded up", () => {
    expect(estimateWait(0, 7, 2)).toBe(0);
    expect(estimateWait(4, 7, 2)).toBe(14);
    expect(estimateWait(3, 7, 2)).toBe(11); // 10.5 -> 11
    expect(estimateWait(3, 7, 0)).toBe(21); // no open counter: treated as one
  });
  it("tickets ahead: earlier waiting tickets only, ties broken by id", () => {
    const t = (id: string, min: number) => ({ id, queuedAt: new Date(`2030-01-01T09:${String(min).padStart(2, "0")}:00Z`) });
    const waiting = [t("a", 0), t("b", 5), t("c", 10), t("d", 10)];
    expect(positionAhead(t("a", 0), waiting)).toBe(0);
    expect(positionAhead(t("c", 10), waiting)).toBe(2);
    expect(positionAhead(t("d", 10), waiting)).toBe(3); // same time as c, larger id
    expect(positionAhead(t("z", 20), waiting)).toBe(4);
  });
});

describe("opening hours", () => {
  const hours = [
    { dow: 1, opens: "09:00", closes: "17:00", closed: false },
    { dow: 2, opens: "09:00", closes: "17:00", closed: false },
    { dow: 3, opens: "09:00", closes: "12:00", closed: false },
    { dow: 0, opens: "00:00", closes: "00:00", closed: true },
  ];
  it("local time in the venue's zone, in winter and in summer", () => {
    expect(localParts(new Date("2030-01-14T08:30:00Z"), "Europe/Brussels")).toEqual({ dow: 1, time: "09:30", date: "2030-01-14" }); // CET
    expect(localParts(new Date("2030-07-15T07:30:00Z"), "Europe/Brussels")).toEqual({ dow: 1, time: "09:30", date: "2030-07-15" }); // CEST
    expect(localParts(new Date("2030-01-14T23:30:00Z"), "Europe/Brussels").date).toBe("2030-01-15"); // already tomorrow in Brussels
  });
  it("open from opening up to, but not including, closing time", () => {
    const tz = "Europe/Brussels";
    expect(isOpenNow(new Date("2030-01-14T07:59:00Z"), tz, hours)).toBe(false); // 08:59 local
    expect(isOpenNow(new Date("2030-01-14T08:00:00Z"), tz, hours)).toBe(true); // 09:00 local
    expect(isOpenNow(new Date("2030-01-14T15:59:00Z"), tz, hours)).toBe(true); // 16:59
    expect(isOpenNow(new Date("2030-01-14T16:00:00Z"), tz, hours)).toBe(false); // 17:00
    expect(isOpenNow(new Date("2030-01-16T11:30:00Z"), tz, hours)).toBe(false); // Wednesday closes at 12:00 (12:30 local)
  });
  it("closed days and days without a row are closed", () => {
    expect(isOpenNow(new Date("2030-01-13T12:00:00Z"), "Europe/Brussels", hours)).toBe(false); // Sunday, closed
    expect(isOpenNow(new Date("2030-01-17T12:00:00Z"), "Europe/Brussels", hours)).toBe(false); // Thursday, no row
    expect(validTime("09:00")).toBe(true);
    expect(validTime("9:00")).toBe(false);
    expect(validTime("24:00")).toBe(false);
  });
});

describe("statistics", () => {
  it("minutes between and means", () => {
    expect(minutesBetween(new Date("2030-01-01T09:00:00Z"), new Date("2030-01-01T09:07:30Z"))).toBe(7.5);
    expect(mean([4, 6, 8])).toBe(6);
    expect(mean([])).toBe(0);
  });
  it("throughput per hour counts only completions inside the window", () => {
    const now = new Date("2030-01-01T12:00:00Z");
    const at = (m: number) => new Date(now.getTime() - m * 60_000);
    expect(throughputPerHour([at(5), at(30), at(59), at(61), at(300)], now)).toBe(3);
    expect(throughputPerHour([at(5), at(30), at(59), at(61), at(100)], now, 2)).toBe(2.5);
    expect(throughputPerHour([], now)).toBe(0);
  });
});
