import { describe, expect, it } from "vitest";
import { boardLink } from "../../src/lib/share";

describe("board links", () => {
  it("names the board, and a folder inside it", () => {
    expect(boardLink("board_abc12345")).toBe("https://forme.md/open/locus/board/board_abc12345");
    expect(boardLink("board_abc12345", "/Mood boards/Night & day/")).toBe("https://forme.md/open/locus/board/board_abc12345?folder=Mood%20boards/Night%20%26%20day");
  });
});
