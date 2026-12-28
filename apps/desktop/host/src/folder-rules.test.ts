import { describe, expect, test } from "bun:test";
import { AgentWrites } from "./agent-writes.ts";
import {
  eventKeyOf,
  fileMatcher,
  fileTypeName,
  globToRegExp,
  identityOf,
  isIgnoredFile,
} from "./folder-rules.ts";

describe("temp and partial files", () => {
  test.each([
    "report.pdf.crdownload",
    "movie.mp4.part",
    "big.iso.partial",
    "photo.jpg.download",
    "~$Budget.xlsx",
    ".~lock.notes.odt#",
    ".DS_Store",
    ".hidden.pdf",
    "Thumbs.db",
    "desktop.ini",
    "draft.txt~",
    "#notes.txt#",
    "file.pdf.sb-1a2b3c4d-XyZ12",
    "setup.tmp",
    "torrent.iso.!ut",
    "ubuntu.iso.aria2",
    ".git/config",
    "Safari.download/file.pdf",
  ])("%s is ignored", (name) => {
    expect(isIgnoredFile(name)).toBe(true);
  });

  test.each(["invoice.pdf", "Invoices/2026-12 Acme.pdf", "photo.JPG", "notes"])(
    "%s counts",
    (name) => {
      expect(isIgnoredFile(name)).toBe(false);
    }
  );
});

describe("file type filters", () => {
  test("pdf, images, documents, any", () => {
    expect(fileMatcher({ fileTypes: "pdf" })("A.PDF")).toBe(true);
    expect(fileMatcher({ fileTypes: "pdf" })("a.png")).toBe(false);
    expect(fileMatcher({ fileTypes: "images" })("IMG_0001.HEIC")).toBe(true);
    expect(fileMatcher({ fileTypes: "images" })("a.pdf")).toBe(false);
    expect(fileMatcher({ fileTypes: "documents" })("a.docx")).toBe(true);
    expect(fileMatcher({ fileTypes: "documents" })("a.zip")).toBe(false);
    expect(fileMatcher({ fileTypes: "any" })("whatever")).toBe(true);
  });

  test("a custom pattern matches the whole name, any case", () => {
    const match = fileMatcher({
      fileTypes: "custom",
      glob: "invoice-*.{pdf,png}",
    });
    expect(match("Invoice-2026.PDF")).toBe(true);
    expect(match("invoice-1.png")).toBe(true);
    expect(match("invoice-1.jpg")).toBe(false);
    expect(match("my invoice-1.pdf")).toBe(false);
    expect(
      fileMatcher({ fileTypes: "custom", glob: "scan_??.[!x]*" })("scan_01.pdf")
    ).toBe(true);
    expect(
      fileMatcher({ fileTypes: "custom", glob: "scan_??.[!x]*" })("scan_01.xls")
    ).toBe(false);
    expect(
      fileMatcher({ fileTypes: "custom", glob: "a+b (1).txt" })("a+b (1).txt")
    ).toBe(true);
  });

  test("a broken pattern matches nothing", () => {
    expect(globToRegExp("{a,b")).toBeNull();
    expect(fileMatcher({ fileTypes: "custom", glob: "{a,b" })("a")).toBe(false);
    expect(fileMatcher({ fileTypes: "custom" })("a")).toBe(false);
  });

  test("type names", () => {
    expect(fileTypeName("a.pdf")).toBe("PDF");
    expect(fileTypeName("a.jpeg")).toBe("Image");
    expect(fileTypeName("a.xlsx")).toBe("Document");
    expect(fileTypeName("a.zip")).toBe("ZIP");
    expect(fileTypeName("Makefile")).toBe("File");
  });
});

describe("identities and keys", () => {
  test("a move keeps the identity; a new version changes the key", () => {
    const stamp = { dev: 1, ino: 42, size: 10, mtimeMs: 1000.4 };
    expect(identityOf(stamp)).toBe("1:42:10:1000");
    expect(identityOf({ ...stamp, ino: 0 })).toBeNull();
    expect(eventKeyOf("added", "a.pdf", stamp)).not.toBe(
      eventKeyOf("added", "a.pdf", { ...stamp, size: 11 })
    );
  });
});

describe("agent writes", () => {
  test("paths and identities an agent touched are skipped until they expire", () => {
    let now = 0;
    const writes = new AgentWrites({ now: () => now, ttlMs: 1000 });
    writes.add(["/w/Invoices/a.pdf"], "1:2:3:4");
    expect(writes.has("/w/Invoices/a.pdf")).toBe(true);
    expect(writes.has("/w/Invoices/../Invoices/a.pdf")).toBe(true);
    expect(writes.has("/w/other.pdf", "1:2:3:4")).toBe(true);
    expect(writes.has("/w/other.pdf")).toBe(false);
    now = 1001;
    expect(writes.has("/w/Invoices/a.pdf")).toBe(false);
    expect(writes.has("/w/other.pdf", "1:2:3:4")).toBe(false);
  });
});
