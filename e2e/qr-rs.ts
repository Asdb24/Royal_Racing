const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function gfInv(a: number): number {
  return GF_EXP[255 - GF_LOG[a]!]!;
}

function rsSyndromes(msg: number[], nsym: number): number[] {
  const synd = new Array<number>(nsym).fill(0);
  for (let i = 0; i < nsym; i += 1) {
    let val = 0;
    const root = GF_EXP[i]!;
    for (let j = 0; j < msg.length; j += 1) val = gfMul(val, root) ^ msg[j]!;
    synd[i] = val;
  }
  return synd;
}

function findErrorLocator(synd: number[], nsym: number): number[] | null {
  let errLoc = [1];
  let oldLoc = [1];
  for (let i = 0; i < nsym; i += 1) {
    let delta = synd[i]!;
    for (let j = 1; j < errLoc.length; j += 1) {
      delta ^= gfMul(errLoc[errLoc.length - 1 - j]!, synd[i - j]!);
    }
    oldLoc.push(0);
    if (delta !== 0) {
      if (oldLoc.length > errLoc.length) {
        const newLoc = oldLoc.map((v) => gfMul(v, delta));
        oldLoc = errLoc.map((v) => gfMul(v, gfInv(delta)));
        errLoc = newLoc;
      }
      const paddedOld = new Array<number>(Math.max(0, errLoc.length - oldLoc.length)).fill(0).concat(oldLoc);
      errLoc = errLoc.map((v, idx) => v ^ gfMul(delta, paddedOld[idx]!));
    }
  }
  return (errLoc.length - 1) * 2 > nsym ? null : errLoc;
}

function computeOmega(synd: number[], errLoc: number[], nsym: number): number[] {
  const omega = new Array<number>(nsym).fill(0);
  const syndRev = [...synd].reverse();
  const locRev = [...errLoc].reverse();
  for (let i = 0; i < locRev.length; i += 1) {
    for (let j = 0; j < syndRev.length; j += 1) {
      if (i + j < nsym) omega[i + j]! ^= gfMul(locRev[i]!, syndRev[j]!);
    }
  }
  return omega;
}

export function rsCorrect(data: number[], nsym: number): number[] | null {
  const msg = [...data];
  const synd = rsSyndromes(msg, nsym);
  if (synd.every((s) => s === 0)) return msg.slice(0, msg.length - nsym);
  const errLoc = findErrorLocator(synd, nsym);
  if (!errLoc) return null;

  const positions: number[] = [];
  for (let i = 0; i < msg.length; i += 1) {
    let sum = 0;
    const xInv = GF_EXP[255 - (i % 255)]!;
    for (let j = 0; j < errLoc.length; j += 1) sum = gfMul(sum, xInv) ^ errLoc[j]!;
    if (sum === 0) positions.push(msg.length - 1 - i);
  }
  if (positions.length !== errLoc.length - 1) return null;

  const omega = computeOmega(synd, errLoc, nsym);
  const locRev = [...errLoc].reverse();
  for (const pos of positions) {
    const x = GF_EXP[(msg.length - 1 - pos) % 255]!;
    const xInv = gfInv(x);
    let num = 0;
    let xp = 1;
    for (let i = 0; i < omega.length; i += 1) {
      num ^= gfMul(omega[i]!, xp);
      xp = gfMul(xp, xInv);
    }
    let den = 0;
    for (let i = 1; i < locRev.length; i += 2) {
      den ^= gfMul(locRev[i]!, GF_EXP[((i - 1) * GF_LOG[xInv]!) % 255]!);
    }
    if (den === 0) return null;
    msg[pos]! ^= gfMul(x, gfMul(num, gfInv(den)));
  }
  return rsSyndromes(msg, nsym).every((s) => s === 0) ? msg.slice(0, msg.length - nsym) : null;
}
