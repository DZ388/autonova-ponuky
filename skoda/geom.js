// Geometria strany PDF: texty a vodorovné linky v bodoch, y zhora.
import * as pdfjs from './lib/pdf.min.js';
const mul = (m, n) => [m[0]*n[0]+m[2]*n[1], m[1]*n[0]+m[3]*n[1], m[0]*n[2]+m[2]*n[3], m[1]*n[2]+m[3]*n[3], m[0]*n[4]+m[2]*n[5]+m[4], m[1]*n[4]+m[3]*n[5]+m[5]];
export async function geometry(doc, n) {
  const page = await doc.getPage(n), H = page.view[3], O = pdfjs.OPS;
  const { items } = await page.getTextContent(), ops = await page.getOperatorList();
  const text = items.filter(i => i.str.trim() && Math.abs(i.transform[1]) < .01).map(i => ({ s: i.str, x: i.transform[4], y: H - i.transform[5], w: i.width, h: Math.abs(i.transform[3]), f: i.fontName }));
  const rules = []; let m = [1, 0, 0, 1, 0, 0]; const st = [];
  ops.fnArray.forEach((f, k) => {
    const a = ops.argsArray[k];
    if (f === O.save) st.push(m); else if (f === O.restore) m = st.pop() || m; else if (f === O.transform) m = mul(m, a);
    else if (f === O.paintFormXObjectBegin) { st.push(m); if (a[0]) m = mul(m, a[0]); } else if (f === O.paintFormXObjectEnd) m = st.pop() || m;
    else if (f === O.constructPath && a[2]) {
      const [x0, y0, x1, y1] = a[2], p = (x, y) => [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]], A = p(x0, y0), B = p(x1, y1);
      const w = Math.abs(A[0]-B[0]), h = Math.abs(A[1]-B[1]);
      if (w > 20) rules.push({ x: Math.min(A[0], B[0]), y: H - Math.max(A[1], B[1]), w, h, op: a[0] });
    }
  });
  return { text, rules, H, W: page.view[2] };
}
