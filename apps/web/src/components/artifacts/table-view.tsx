import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  ArtifactField,
  CellValue,
} from "@handoff/backend/convex/artifactModel";
import { Add01Icon, Edit02Icon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import type { ChangeEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { entryValues, shownCell } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// A table an agent made (artifactModel "table"): read it, or click Edit to
// change cells and add rows; Save makes a new version (your edits within a
// few minutes stay one version), so the agent's original is one step back.

type Draft = string[][];

const toDraft = (
  columns: readonly ArtifactField[],
  rows: readonly (readonly CellValue[])[]
): Draft =>
  rows.map((row) =>
    columns.map((_column, index) => {
      const value = row[index] ?? null;
      if (typeof value === "boolean") {
        return value ? "yes" : "no";
      }
      return value === null ? "" : String(value);
    })
  );

const fromDraft = (
  columns: readonly ArtifactField[],
  draft: Draft
): CellValue[][] =>
  draft
    .filter((row) => row.some((cell) => cell.trim() !== ""))
    .map((row) => {
      const values = entryValues(
        columns,
        Object.fromEntries(
          columns.map((column, index) => [column.key, row[index] ?? ""])
        )
      );
      return columns.map((column) => values[column.key] ?? null);
    });

const HEAD =
  "border-divider bg-background text-fg-2 sticky top-0 h-[34px] border-r border-b px-2.5 text-left text-xs font-medium whitespace-nowrap last:border-r-0";
const CELL =
  "border-divider h-9 max-w-[260px] truncate border-r border-b px-2.5 last:border-r-0";

const CellInput = ({
  column,
  onChange,
  row,
  value,
}: {
  column: number;
  onChange: (row: number, column: number, value: string) => void;
  row: number;
  value: string;
}) => {
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(row, column, event.target.value),
    [column, onChange, row]
  );
  return (
    <input
      aria-label={`Row ${row + 1}, column ${column + 1}`}
      className="h-full w-full bg-transparent px-2.5 outline-none focus:shadow-[inset_0_0_0_2px_var(--ring)]"
      onChange={onInput}
      value={value}
    />
  );
};

export const TableView = ({
  artifactId,
  columns,
  editable,
  rows,
}: {
  artifactId: Id<"artifacts">;
  columns: ArtifactField[];
  /** False on an older version: only the newest is edited. */
  editable: boolean;
  rows: CellValue[][];
}) => {
  const editTable = useMutation(api.artifacts.editTable);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const startEdit = useCallback(
    () => setDraft(toDraft(columns, rows)),
    [columns, rows]
  );
  const cancel = useCallback(() => setDraft(null), []);
  const onChange = useCallback(
    (row: number, column: number, value: string) =>
      setDraft((current) =>
        current
          ? current.map((cells, index) =>
              index === row
                ? cells.map((cell, at) => (at === column ? value : cell))
                : cells
            )
          : current
      ),
    []
  );
  const addRow = useCallback(
    () =>
      setDraft((current) =>
        current ? [...current, columns.map(() => "")] : current
      ),
    [columns]
  );
  const save = useCallback(async () => {
    if (!draft) {
      return;
    }
    setSaving(true);
    try {
      await editTable({ artifactId, rows: fromDraft(columns, draft) });
      setDraft(null);
      toast.success("Saved as a new version.");
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't save the table."));
    } finally {
      setSaving(false);
    }
  }, [artifactId, columns, draft, editTable]);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="max-h-[70vh] overflow-auto rounded-lg border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {columns.map((column) => (
                <th className={HEAD} key={column.key} scope="col">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {draft
              ? draft.map((cells, row) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: draft rows have no ids; they only grow at the end
                  <tr key={row}>
                    {cells.map((cell, column) => (
                      <td
                        className="border-divider h-9 border-r border-b p-0 last:border-r-0"
                        key={columns[column]?.key ?? column}
                      >
                        <CellInput
                          column={column}
                          onChange={onChange}
                          row={row}
                          value={cell}
                        />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((cells, row) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a version's rows never reorder
                  <tr className="hover:bg-surface-2" key={row}>
                    {columns.map((column, index) => (
                      <td className={CELL} key={column.key}>
                        {shownCell(column, cells[index])}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && !draft ? (
        <p className="text-fg-3 text-sm">No rows yet.</p>
      ) : null}
      {editable ? (
        <div className="flex items-center gap-1.5">
          {draft ? (
            <>
              <Button onClick={addRow} size="sm" variant="ghost">
                <Icon icon={Add01Icon} />
                Add row
              </Button>
              <span className="flex-1" />
              <Button onClick={cancel} size="sm" variant="ghost">
                Cancel
              </Button>
              <Button disabled={saving} onClick={save} size="sm">
                Save
              </Button>
            </>
          ) : (
            <Button onClick={startEdit} size="sm" variant="secondary">
              <Icon icon={Edit02Icon} />
              Edit
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
};
