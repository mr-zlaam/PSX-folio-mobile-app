export type XlsxSheetTable = {
  name: string;
  rows: string[][];
};

type ZipMember = {
  fileName: string;
  compressionMethod: number;
  compressedBytes: Uint8Array;
  uncompressedSize: number;
};

type PrefixTree = {
  maxBits: number;
  table: Int32Array;
};

const LENGTH_PARAMETERS: readonly { base: number; extra: number }[] = (() => {
  const list: { base: number; extra: number }[] = [];
  let currentBase = 3;
  for (let index = 0; index < 28; index += 1) {
    const extra = index < 4 ? 0 : Math.floor((index - 4) / 4);
    list.push({ base: currentBase, extra });
    currentBase += 1 << extra;
  }
  list.push({ base: 258, extra: 0 });
  return list;
})();

const DISTANCE_PARAMETERS: readonly { base: number; extra: number }[] = (() => {
  const list: { base: number; extra: number }[] = [];
  let currentBase = 1;
  for (let index = 0; index < 30; index += 1) {
    const extra = index < 2 ? 0 : Math.floor((index - 2) / 2);
    list.push({ base: currentBase, extra });
    currentBase += 1 << extra;
  }
  return list;
})();

const HEADER_CODE_PERM = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

function buildPrefixTree(codeLengths: ArrayLike<number>): PrefixTree {
  let maxBits = 0;
  for (let i = 0; i < codeLengths.length; i += 1) {
    const len = codeLengths[i] ?? 0;
    if (len > maxBits) {
      maxBits = len;
    }
  }
  if (maxBits === 0) {
    return { maxBits: 1, table: new Int32Array(2).fill(-1) };
  }

  const bitLengthCounts = new Int32Array(maxBits + 1);
  for (let i = 0; i < codeLengths.length; i += 1) {
    const len = codeLengths[i] ?? 0;
    if (len > 0) {
      bitLengthCounts[len] += 1;
    }
  }

  const nextCodeByLength = new Int32Array(maxBits + 1);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits += 1) {
    code = (code + bitLengthCounts[bits - 1]!) << 1;
    nextCodeByLength[bits] = code;
  }

  const tableSize = 1 << maxBits;
  const table = new Int32Array(tableSize).fill(-1);

  for (let symbol = 0; symbol < codeLengths.length; symbol += 1) {
    const len = codeLengths[symbol] ?? 0;
    if (len <= 0) {
      continue;
    }
    const assignedCode = nextCodeByLength[len]!;
    nextCodeByLength[len] = assignedCode + 1;

    let reversed = 0;
    for (let bit = 0; bit < len; bit += 1) {
      reversed = (reversed << 1) | ((assignedCode >>> bit) & 1);
    }

    const packedValue = (symbol << 8) | len;
    const stride = 1 << len;
    for (let slot = reversed; slot < tableSize; slot += stride) {
      table[slot] = packedValue;
    }
  }

  return { maxBits, table };
}

const STATIC_LIT_TREE = (() => {
  const lengths = new Uint8Array(288);
  lengths.fill(8, 0, 144);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  lengths.fill(8, 280, 288);
  return buildPrefixTree(lengths);
})();

const STATIC_DIST_TREE = (() => {
  const lengths = new Uint8Array(32).fill(5);
  return buildPrefixTree(lengths);
})();

function decompressDeflateRaw(
  compressed: Uint8Array,
  expectedSizeHint = 0
): Uint8Array {
  let bytePos = 0;
  let bitWindow = 0;
  let bitsInWindow = 0;

  const ensureBits = (count: number) => {
    while (bitsInWindow < count) {
      const nextByte = bytePos < compressed.length ? compressed[bytePos++]! : 0;
      bitWindow |= nextByte << bitsInWindow;
      bitsInWindow += 8;
    }
  };

  const pullBits = (count: number): number => {
    if (count === 0) {
      return 0;
    }
    ensureBits(count);
    const result = bitWindow & ((1 << count) - 1);
    bitWindow >>>= count;
    bitsInWindow -= count;
    return result;
  };

  const pullSymbol = (tree: PrefixTree): number => {
    ensureBits(tree.maxBits);
    const entry = tree.table[bitWindow & ((1 << tree.maxBits) - 1)]!;
    if (entry < 0) {
      throw new Error("Invalid compressed stream token.");
    }
    const bitLen = entry & 0xff;
    bitWindow >>>= bitLen;
    bitsInWindow -= bitLen;
    return entry >>> 8;
  };

  let buffer = new Uint8Array(
    Math.max(expectedSizeHint || compressed.length * 4, 4096)
  );
  let writeCursor = 0;

  const reserve = (additional: number) => {
    const needed = writeCursor + additional;
    if (needed <= buffer.length) {
      return;
    }
    let nextCapacity = buffer.length * 2;
    while (nextCapacity < needed) {
      nextCapacity *= 2;
    }
    const grown = new Uint8Array(nextCapacity);
    grown.set(buffer.subarray(0, writeCursor));
    buffer = grown;
  };

  let isFinalBlock = 0;
  while (isFinalBlock === 0) {
    isFinalBlock = pullBits(1);
    const blockMode = pullBits(2);

    if (blockMode === 0) {
      bitWindow = 0;
      bitsInWindow = 0;
      if (bytePos + 4 > compressed.length) {
        throw new Error("Truncated uncompressed block header.");
      }
      const rawLength = compressed[bytePos]! | (compressed[bytePos + 1]! << 8);
      bytePos += 4;
      reserve(rawLength);
      buffer.set(compressed.subarray(bytePos, bytePos + rawLength), writeCursor);
      writeCursor += rawLength;
      bytePos += rawLength;
      continue;
    }

    if (blockMode !== 1 && blockMode !== 2) {
      throw new Error("Unsupported deflate block mode.");
    }

    let litTree = STATIC_LIT_TREE;
    let distTree = STATIC_DIST_TREE;

    if (blockMode === 2) {
      const numLitCodes = pullBits(5) + 257;
      const numDistCodes = pullBits(5) + 1;
      const numHeaderCodes = pullBits(4) + 4;

      const headerCodeLengths = new Uint8Array(19);
      for (let i = 0; i < numHeaderCodes; i += 1) {
        headerCodeLengths[HEADER_CODE_PERM[i]!] = pullBits(3);
      }
      const headerTree = buildPrefixTree(headerCodeLengths);

      const combinedLengths = new Uint8Array(numLitCodes + numDistCodes);
      let idx = 0;
      while (idx < combinedLengths.length) {
        const sym = pullSymbol(headerTree);
        if (sym < 16) {
          combinedLengths[idx++] = sym;
        } else if (sym === 16) {
          const prev = idx > 0 ? combinedLengths[idx - 1]! : 0;
          const repeat = pullBits(2) + 3;
          for (let r = 0; r < repeat && idx < combinedLengths.length; r += 1) {
            combinedLengths[idx++] = prev;
          }
        } else if (sym === 17) {
          const repeat = pullBits(3) + 3;
          idx += repeat;
        } else if (sym === 18) {
          const repeat = pullBits(7) + 11;
          idx += repeat;
        } else {
          throw new Error("Invalid code length symbol.");
        }
      }

      litTree = buildPrefixTree(combinedLengths.subarray(0, numLitCodes));
      distTree = buildPrefixTree(combinedLengths.subarray(numLitCodes));
    }

    while (true) {
      const symbol = pullSymbol(litTree);
      if (symbol === 256) {
        break;
      }
      if (symbol < 256) {
        reserve(1);
        buffer[writeCursor++] = symbol;
        continue;
      }

      const lenSpec = LENGTH_PARAMETERS[symbol - 257];
      if (!lenSpec) {
        throw new Error("Out of range length symbol.");
      }
      const copyLen = lenSpec.base + pullBits(lenSpec.extra);

      const distSymbol = pullSymbol(distTree);
      const distSpec = DISTANCE_PARAMETERS[distSymbol];
      if (!distSpec) {
        throw new Error("Out of range distance symbol.");
      }
      const copyDist = distSpec.base + pullBits(distSpec.extra);

      reserve(copyLen);
      let srcCursor = writeCursor - copyDist;
      for (let c = 0; c < copyLen; c += 1) {
        buffer[writeCursor++] = buffer[srcCursor++] ?? 0;
      }
    }
  }

  return buffer.subarray(0, writeCursor);
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

export function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(bytes);
    } catch {
      // Fall through to manual UTF-8 decoder.
    }
  }

  let output = "";
  let index = 0;
  while (index < bytes.length) {
    const b0 = bytes[index++]!;
    if (b0 < 0x80) {
      output += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[index++] ?? 0;
      output += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[index++] ?? 0;
      const b2 = bytes[index++] ?? 0;
      output += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      );
    } else {
      const b1 = bytes[index++] ?? 0;
      const b2 = bytes[index++] ?? 0;
      const b3 = bytes[index++] ?? 0;
      const codePoint =
        (((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          (b3 & 0x3f)) -
        0x10000;
      output += String.fromCharCode(
        0xd800 + (codePoint >> 10),
        0xdc00 + (codePoint & 0x3ff)
      );
    }
  }
  return output;
}

export function isZipArchiveBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function extractZipMembers(bytes: Uint8Array): Map<string, string> {
  const members: ZipMember[] = [];

  let eocdOffset = -1;
  const minEocdSearch = Math.max(0, bytes.length - 65557);
  for (let pos = bytes.length - 22; pos >= minEocdSearch; pos -= 1) {
    if (readU32LE(bytes, pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const entryCount = readU16LE(bytes, eocdOffset + 10);
    const centralDirOffset = readU32LE(bytes, eocdOffset + 16);
    let cursor = centralDirOffset;

    for (
      let index = 0;
      index < entryCount && cursor + 46 <= bytes.length;
      index += 1
    ) {
      if (readU32LE(bytes, cursor) !== 0x02014b50) {
        break;
      }
      const compressionMethod = readU16LE(bytes, cursor + 10);
      const compressedSize = readU32LE(bytes, cursor + 20);
      const uncompressedSize = readU32LE(bytes, cursor + 24);
      const nameLen = readU16LE(bytes, cursor + 28);
      const extraLen = readU16LE(bytes, cursor + 30);
      const commentLen = readU16LE(bytes, cursor + 32);
      const localHeaderOffset = readU32LE(bytes, cursor + 42);

      const fileName = decodeUtf8Bytes(
        bytes.subarray(cursor + 46, cursor + 46 + nameLen)
      );
      cursor += 46 + nameLen + extraLen + commentLen;

      if (
        localHeaderOffset + 30 <= bytes.length &&
        readU32LE(bytes, localHeaderOffset) === 0x04034b50
      ) {
        const localNameLen = readU16LE(bytes, localHeaderOffset + 26);
        const localExtraLen = readU16LE(bytes, localHeaderOffset + 28);
        const dataOffset =
          localHeaderOffset + 30 + localNameLen + localExtraLen;
        if (dataOffset + compressedSize <= bytes.length) {
          members.push({
            fileName: fileName.replace(/\\/g, "/").replace(/^\/+/, ""),
            compressionMethod,
            compressedBytes: bytes.subarray(
              dataOffset,
              dataOffset + compressedSize
            ),
            uncompressedSize,
          });
        }
      }
    }
  }

  if (members.length === 0) {
    let cursor = 0;
    while (cursor + 30 <= bytes.length) {
      if (readU32LE(bytes, cursor) !== 0x04034b50) {
        break;
      }
      const flags = readU16LE(bytes, cursor + 6);
      const compressionMethod = readU16LE(bytes, cursor + 8);
      const compressedSize = readU32LE(bytes, cursor + 18);
      const uncompressedSize = readU32LE(bytes, cursor + 22);
      const nameLen = readU16LE(bytes, cursor + 26);
      const extraLen = readU16LE(bytes, cursor + 28);
      const fileName = decodeUtf8Bytes(
        bytes.subarray(cursor + 30, cursor + 30 + nameLen)
      );
      const dataOffset = cursor + 30 + nameLen + extraLen;

      if (
        (flags & 0x08) !== 0 ||
        dataOffset + compressedSize > bytes.length
      ) {
        break;
      }

      members.push({
        fileName: fileName.replace(/\\/g, "/").replace(/^\/+/, ""),
        compressionMethod,
        compressedBytes: bytes.subarray(
          dataOffset,
          dataOffset + compressedSize
        ),
        uncompressedSize,
      });
      cursor = dataOffset + compressedSize;
    }
  }

  const xmlFiles = new Map<string, string>();
  for (const member of members) {
    const lowerName = member.fileName.toLowerCase();
    if (!lowerName.endsWith(".xml") && !lowerName.endsWith(".rels")) {
      continue;
    }
    try {
      let rawBytes: Uint8Array;
      if (member.compressionMethod === 0) {
        rawBytes = member.compressedBytes;
      } else if (member.compressionMethod === 8) {
        rawBytes = decompressDeflateRaw(
          member.compressedBytes,
          member.uncompressedSize
        );
      } else {
        continue;
      }
      xmlFiles.set(member.fileName, decodeUtf8Bytes(rawBytes));
    } catch {
      // Skip unreadable entry and continue inspecting remaining sheets.
    }
  }

  return xmlFiles;
}

function decodeXmlText(value: string): string {
  return value
    .replace(/_x000D_\n?/gi, "\n")
    .replace(/_x000A_/gi, "\n")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    });
}

function parseSharedStringsXml(xml: string | undefined): string[] {
  if (!xml) {
    return [];
  }
  const strings: string[] = [];
  const siMatches =
    xml.match(
      /<(?:[A-Za-z0-9_-]+:)?si\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?si>/gi
    ) ?? [];
  for (const siBlock of siMatches) {
    const textParts: string[] = [];
    const tRegex =
      /<(?:[A-Za-z0-9_-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?t>/gi;
    let tMatch = tRegex.exec(siBlock);
    while (tMatch !== null) {
      textParts.push(decodeXmlText(tMatch[1] ?? ""));
      tMatch = tRegex.exec(siBlock);
    }
    strings.push(textParts.join(""));
  }
  return strings;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      index = index * 26 + (code - 64);
    }
  }
  return Math.max(0, index - 1);
}

function parseWorksheetXml(
  sheetXml: string,
  sharedStrings: string[]
): string[][] {
  const rows: string[][] = [];
  const rowMatches =
    sheetXml.match(
      /<(?:[A-Za-z0-9_-]+:)?row\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?row>/gi
    ) ?? [];

  for (const rowBlock of rowMatches) {
    const rowCells: string[] = [];
    let nextColumnIndex = 0;
    const cellRegex =
      /<(?:[A-Za-z0-9_-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?c>)/gi;
    let cellMatch = cellRegex.exec(rowBlock);

    while (cellMatch !== null) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";

      const refMatch = attrs.match(/\br=["']([A-Za-z]+)\d+["']/i);
      const colIndex = refMatch?.[1]
        ? columnLettersToIndex(refMatch[1])
        : nextColumnIndex;
      nextColumnIndex = colIndex + 1;

      const typeMatch = attrs.match(/\bt=["']([^"']+)["']/i);
      const cellType = (typeMatch?.[1] ?? "").toLowerCase();

      let cellValue = "";
      if (cellType === "inlineStr" || cellType === "inlinestr") {
        const parts: string[] = [];
        const tRegex =
          /<(?:[A-Za-z0-9_-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?t>/gi;
        let tMatch = tRegex.exec(body);
        while (tMatch !== null) {
          parts.push(decodeXmlText(tMatch[1] ?? ""));
          tMatch = tRegex.exec(body);
        }
        cellValue = parts.join("");
      } else {
        const vMatch = body.match(
          /<(?:[A-Za-z0-9_-]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?v>/i
        );
        const rawV = vMatch?.[1]?.trim() ?? "";
        if (cellType === "s") {
          const strIndex = Number.parseInt(rawV, 10);
          cellValue =
            Number.isFinite(strIndex) && strIndex >= 0
              ? (sharedStrings[strIndex] ?? "")
              : "";
        } else if (cellType === "b") {
          cellValue = rawV === "1" ? "TRUE" : "FALSE";
        } else if (rawV.length > 0) {
          cellValue = decodeXmlText(rawV);
        } else {
          const tMatch = body.match(
            /<(?:[A-Za-z0-9_-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?t>/i
          );
          if (tMatch?.[1]) {
            cellValue = decodeXmlText(tMatch[1]);
          }
        }
      }

      while (rowCells.length < colIndex) {
        rowCells.push("");
      }
      rowCells[colIndex] = cellValue.trim();

      cellMatch = cellRegex.exec(rowBlock);
    }

    if (rowCells.some((cell) => cell.length > 0)) {
      rows.push(rowCells);
    }
  }

  return rows;
}

function getXmlFileIgnoreCase(
  xmlFiles: Map<string, string>,
  targetPath: string
): string | undefined {
  const direct = xmlFiles.get(targetPath);
  if (direct !== undefined) {
    return direct;
  }
  const targetLower = targetPath.toLowerCase();
  for (const [name, content] of xmlFiles.entries()) {
    if (name.toLowerCase() === targetLower) {
      return content;
    }
  }
  return undefined;
}

function normalizeWorkbookRelTarget(target: string): string {
  const cleaned = target.replace(/\\/g, "/").trim();
  if (cleaned.startsWith("/")) {
    return cleaned.replace(/^\/+/, "");
  }
  const withoutDot = cleaned.replace(/^(?:\.\.\/|\.\/)+/, "");
  if (withoutDot.toLowerCase().startsWith("xl/")) {
    return withoutDot;
  }
  return `xl/${withoutDot}`;
}

export function parseXlsxArchiveTables(bytes: Uint8Array): XlsxSheetTable[] {
  const xmlFiles = extractZipMembers(bytes);
  if (xmlFiles.size === 0) {
    return [];
  }

  const sharedStringsXml = getXmlFileIgnoreCase(xmlFiles, "xl/sharedStrings.xml");
  const sharedStrings = parseSharedStringsXml(sharedStringsXml);

  const sheetNameByPath = new Map<string, string>();
  const workbookXml = getXmlFileIgnoreCase(xmlFiles, "xl/workbook.xml");
  const relsXml = getXmlFileIgnoreCase(xmlFiles, "xl/_rels/workbook.xml.rels");

  if (workbookXml && relsXml) {
    const targetByRelId = new Map<string, string>();
    const relRegex = /<Relationship\b([^>]*?)\/?>/gi;
    let relMatch = relRegex.exec(relsXml);
    while (relMatch !== null) {
      const attrs = relMatch[1] ?? "";
      const id = attrs.match(/\bId=["']([^"']+)["']/i)?.[1];
      const target = attrs.match(/\bTarget=["']([^"']+)["']/i)?.[1];
      if (id && target) {
        targetByRelId.set(id, normalizeWorkbookRelTarget(target));
      }
      relMatch = relRegex.exec(relsXml);
    }

    const sheetRegex = /<sheet\b([^>]*?)\/?>/gi;
    let sheetMatch = sheetRegex.exec(workbookXml);
    while (sheetMatch !== null) {
      const attrs = sheetMatch[1] ?? "";
      const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1];
      const relId = attrs.match(/\br:id=["']([^"']+)["']/i)?.[1];
      if (name && relId) {
        const path = targetByRelId.get(relId);
        if (path) {
          sheetNameByPath.set(path.toLowerCase(), decodeXmlText(name));
        }
      }
      sheetMatch = sheetRegex.exec(workbookXml);
    }
  }

  const worksheetEntries = Array.from(xmlFiles.entries())
    .filter(([name]) => /^xl\/worksheets\/[^/]+\.xml$/i.test(name))
    .sort(([first], [second]) =>
      first.localeCompare(second, undefined, { numeric: true })
    );

  const tables: XlsxSheetTable[] = [];
  for (const [path, sheetXml] of worksheetEntries) {
    const rows = parseWorksheetXml(sheetXml, sharedStrings);
    if (rows.length > 0) {
      tables.push({
        name: sheetNameByPath.get(path.toLowerCase()) ?? path,
        rows,
      });
    }
  }

  return tables;
}
