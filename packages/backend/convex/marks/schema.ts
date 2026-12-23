import type { MarkSpec, Part, Shape } from "./types";

/** Checks the form of a spec: only known fields, on the grid, inside bounds. */

export interface Issue {
  message: string;
  rule: string;
  where?: string;
}

/** What every shape needs, in order. Anything else in a spec, colours included, is rejected. */
export const FIELDS: Record<Shape["kind"], string[]> = {
  block: ["x", "y", "w", "h"],
  disc: ["cx", "cy", "r"],
  half: ["cx", "cy", "r", "face"],
  quarter: ["cx", "cy", "r", "dir"],
  wedge: ["cx", "cy", "r", "from", "to"],
  ring: ["cx", "cy", "r", "hole", "from", "to"],
  crescent: ["cx", "cy", "r", "bx", "by", "br"],
  ramp: ["x", "y", "w", "h", "corner"],
  triangle: ["x", "y", "w", "h", "point"],
  key: ["x", "y", "w", "h", "base"],
  leaf: ["x", "y", "w", "h", "skew"],
  angle: ["x", "y", "w", "h", "t", "corner"],
  stairs: ["x", "y", "w", "h", "steps"],
  cut: ["x", "y", "w", "h", "cut", "corner"],
  notch: ["x", "y", "w", "h", "edge", "bites"],
};

const SIDES = ["n", "e", "s", "w"];
const CORNERS = ["ne", "se", "sw", "nw"];
const CHOICES: Record<string, string[]> = {
  face: SIDES,
  point: SIDES,
  edge: SIDES,
  dir: CORNERS,
  corner: CORNERS,
};
const ROUTES = ["straight", "xy", "climb", "rail"];
const FORMS = ["round", "square", "key"];
const TOP_FIELDS = new Set([
  "id",
  "name",
  "verb",
  "why",
  "tags",
  "parts",
  "small",
  "mirror",
]);
const PART_FIELDS = new Set([
  "shape",
  "work",
  "pivot",
  "route",
  "clear",
  "rest",
  "end",
  "mid",
  "out",
  "cycle",
]);
const BITE_FIELDS = new Set(["at", "size", "depth", "form", "floor"]);
const POSE_RANGE: Record<string, [number, number]> = {
  x: [-16, 16],
  y: [-16, 16],
  rotate: [-180, 180],
  sx: [0.25, 4],
  sy: [0.25, 4],
};
/** Longest text a spec may carry. */
export const TEXT_MAX = { id: 60, name: 80, verb: 40, why: 200, tag: 32 };
export const TAGS_MAX = 8;
const ANGLES = new Set(["from", "to"]);
const POSITIVE = new Set(["w", "h", "r", "t", "br", "hole", "base", "cut"]);
const HALF_STEP = new Set(["x", "y", "w", "h", "t", "cut"]);
const TENTH_STEP = new Set(["cx", "cy", "r", "hole", "bx", "by", "br", "base"]);

type Bag = Record<string, unknown>;
type Report = (rule: string, message: string) => void;

const isBag = (value: unknown): value is Bag =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const onStep = (value: number, step: number): boolean =>
  Math.abs(value / step - Math.round(value / step)) < 1e-6;
const isGridNumber = (value: unknown): value is number =>
  isNumber(value) && value > 0 && value <= 24;

const isBite = (bite: unknown): boolean =>
  isBag(bite) &&
  Object.keys(bite).every((key) => BITE_FIELDS.has(key)) &&
  isGridNumber(bite.at) &&
  isGridNumber(bite.size) &&
  isGridNumber(bite.depth) &&
  FORMS.includes(bite.form as string) &&
  (bite.floor === undefined || isGridNumber(bite.floor));

const checkNumber = (key: string, value: unknown, report: Report): void => {
  if (!isNumber(value) || Math.abs(value) > (ANGLES.has(key) ? 720 : 24)) {
    report("schema", `${key} must be a number inside the 24 grid.`);
    return;
  }
  if (POSITIVE.has(key) && value <= 0) {
    report("schema", `${key} must be above 0.`);
    return;
  }
  if (key === "steps" && !(Number.isInteger(value) && value > 1 && value < 6)) {
    report("schema", "steps must be 2, 3, 4 or 5.");
  }
  if (HALF_STEP.has(key) && !onStep(value, 0.5)) {
    report(
      "grid",
      `${key} = ${value} is off the grid. Straight edges sit on 0.5 steps.`
    );
  }
  if (TENTH_STEP.has(key) && !onStep(value, 0.1)) {
    report("grid", `${key} = ${value}. Curves use 0.1 steps.`);
  }
};

const checkField = (key: string, value: unknown, report: Report): void => {
  if (key === "bites") {
    const fine =
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= 3 &&
      value.every(isBite);
    if (!fine) {
      report(
        "schema",
        "bites needs 1 to 3 items of {at, size, depth, form}, inside the grid."
      );
    }
    return;
  }
  const choices = CHOICES[key];
  if (!choices) {
    checkNumber(key, value, report);
  } else if (!choices.includes(value as string)) {
    report("schema", `${key} must be one of ${choices.join(", ")}.`);
  }
};

const sweepIsWrong = (shape: Bag): boolean => {
  if (!(isNumber(shape.from) && isNumber(shape.to))) {
    return false;
  }
  const sweep = shape.to - shape.from;
  return sweep <= 0 || sweep >= 360;
};

const checkShape = (shape: unknown, report: Report): void => {
  const kind = isBag(shape) ? String(shape.kind) : "nothing";
  const need = Object.hasOwn(FIELDS, kind)
    ? FIELDS[kind as Shape["kind"]]
    : undefined;
  if (!(need && isBag(shape))) {
    report(
      "schema",
      `Unknown shape "${kind.slice(0, 40)}". Use one of ${Object.keys(FIELDS).join(", ")}.`
    );
    return;
  }
  for (const key of Object.keys(shape)) {
    if (key !== "kind" && !need.includes(key)) {
      report("schema", `${kind} has no "${key.slice(0, 40)}".`);
    }
  }
  for (const key of need) {
    checkField(key, shape[key], report);
  }
  if (sweepIsWrong(shape)) {
    report("schema", '"to" must be 1 to 359 degrees past "from".');
  }
  if (
    kind === "ring" &&
    isNumber(shape.hole) &&
    isNumber(shape.r) &&
    shape.hole >= shape.r
  ) {
    report("schema", "hole must be smaller than r.");
  }
};

const checkPose = (pose: unknown, report: Report): void => {
  if (pose === undefined) {
    return;
  }
  if (!isBag(pose)) {
    report("schema", "A pose is an object of x, y, rotate, sx, sy.");
    return;
  }
  for (const [key, value] of Object.entries(pose)) {
    const range = POSE_RANGE[key];
    if (!(range && isNumber(value) && value >= range[0] && value <= range[1])) {
      report(
        "schema",
        `Pose ${key.slice(0, 40)} = ${String(value).slice(0, 40)} is out of range.`
      );
    }
  }
};

const isPivot = (pivot: unknown): boolean =>
  Array.isArray(pivot) &&
  pivot.length === 2 &&
  pivot.every((value) => isNumber(value) && value >= 0 && value <= 24);

const checkPart = (part: Bag, report: Report): void => {
  checkShape(part.shape, report);
  for (const key of Object.keys(part)) {
    if (!PART_FIELDS.has(key)) {
      report("schema", `Unknown field "${key.slice(0, 40)}".`);
    }
  }
  if (part.work !== undefined && part.work !== true) {
    report("schema", "work is true or left out.");
  }
  if (part.route !== undefined && !ROUTES.includes(part.route as string)) {
    report("schema", "Unknown route.");
  }
  if (part.clear !== undefined && !isNumber(part.clear)) {
    report("schema", "clear must be a number.");
  }
  if (part.pivot !== undefined && !isPivot(part.pivot)) {
    report("schema", "pivot is [x, y] inside the grid.");
  }
  for (const key of ["rest", "end", "mid", "out"]) {
    checkPose(part[key], report);
  }
  if (part.cycle === undefined) {
    return;
  }
  if (
    !Array.isArray(part.cycle) ||
    part.cycle.length < 1 ||
    part.cycle.length > 4
  ) {
    report("schema", "cycle takes 1 to 4 poses.");
    return;
  }
  for (const pose of part.cycle) {
    checkPose(pose, report);
  }
};

const checkText = (mark: Bag, report: (where: string, m: string) => void) => {
  for (const key of ["id", "name", "verb", "why"] as const) {
    const value = mark[key];
    if (typeof value !== "string" || !value.trim()) {
      report(key, "Needs text.");
    } else if (value.length > TEXT_MAX[key]) {
      report(key, `Keep it under ${TEXT_MAX[key]} characters.`);
    }
  }
  const { tags } = mark;
  const tagsFine =
    Array.isArray(tags) &&
    tags.length <= TAGS_MAX &&
    tags.every((tag) => typeof tag === "string" && tag.length <= TEXT_MAX.tag);
  if (!tagsFine) {
    report("tags", `Needs a list of up to ${TAGS_MAX} short words.`);
  }
};

/** Problems with the form of `raw`; when none has rule "schema" it is a `MarkSpec`. */
export const checkSchema = (raw: unknown): Issue[] => {
  if (!(isBag(raw) && Array.isArray(raw.parts))) {
    return [
      { rule: "schema", message: "Expected an object with a parts array." },
    ];
  }
  const issues: Issue[] = [];
  const bad = (where: string, message: string): void => {
    issues.push({ rule: "schema", where, message });
  };
  for (const key of Object.keys(raw)) {
    if (!TOP_FIELDS.has(key)) {
      bad(
        key.slice(0, 40),
        `Unknown field "${key.slice(0, 40)}". Colours are not part of a mark.`
      );
    }
  }
  checkText(raw, bad);
  if (raw.mirror !== undefined && raw.mirror !== true) {
    bad("mirror", "mirror is true or left out.");
  }
  if (raw.parts.length < 2 || raw.parts.length > 4) {
    bad("parts", `Has ${raw.parts.length} parts. Use 2 to 4.`);
    return issues;
  }
  if (raw.parts.filter((part) => isBag(part) && part.work).length !== 1) {
    bad("parts", "Exactly one part must have work: true.");
  }
  for (const [index, part] of raw.parts.entries()) {
    const where = `parts[${index}]`;
    if (isBag(part)) {
      checkPart(part, (rule, message) => {
        issues.push({ rule, where, message });
      });
    } else {
      bad(where, "Each part is an object with a shape.");
    }
  }
  if (Array.isArray(raw.small)) {
    for (const shape of raw.small) {
      checkShape(shape, (rule, message) => {
        issues.push({ rule, where: "small", message });
      });
    }
  }
  return issues;
};

/** The part drawn in the accent. Every checked mark has exactly one. */
export const workPart = (mark: MarkSpec): Part =>
  mark.parts.find((part) => part.work) as Part;
