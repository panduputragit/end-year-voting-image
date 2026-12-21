import assert from "node:assert/strict";
import { isUploadClosed } from "./upload-status.ts";

const deadline = "2030-01-01T00:00:00.000Z";
const time = new Date(deadline).getTime();
assert.equal(isUploadClosed({}, time), false);
assert.equal(isUploadClosed({ uploadDeadline: deadline }, time - 1), false);
assert.equal(isUploadClosed({ uploadDeadline: deadline }, time), true);
assert.equal(isUploadClosed({ uploadClosed: true }, time), true);
