import test from "node:test"
import assert from "node:assert/strict"
import { parseModelIDs } from "../src/discovery.ts"

test("parses manually entered model IDs, skipping duplicates and unusable IDs", () => {
  assert.deepEqual(
    parseModelIDs("llama-3, gpt-4\nllama-3 bad#id sk-test bad\x00id "),
    [
      { id: "llama-3", name: "llama-3" },
      { id: "gpt-4", name: "gpt-4" },
      { id: "sk-test", name: "sk-test" },
    ],
  )
  assert.deepEqual(parseModelIDs(" , \n"), [])
})
