// SPDX-License-Identifier: GPL-3.0-or-later
// 后台线程：接一件烘贴图的活（crayon.js 的 bake 派的），烘好了把字节交回去
import { KINDS } from "./crayon.js";

const buffers = (x) => (ArrayBuffer.isView(x) ? [x.buffer] : x && typeof x === "object" ? Object.values(x).flatMap(buffers) : []);
self.onmessage = ({ data: [kind, job] }) => { const out = KINDS[kind](job); self.postMessage(out, buffers(out)); };
