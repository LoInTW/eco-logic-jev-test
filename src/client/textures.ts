import type Phaser from 'phaser';

export const TILE = 8;

/** 8x8 pixel sprites. Each char maps to a palette colour; '.' is transparent. */
export const PALETTE: Readonly<Record<string, number>> = {
  k: 0x111318, w: 0x4c566a, W: 0x3b4252, g: 0x1e222b,
  s: 0xf2d0a4, b: 0x5e81ac, r: 0xbf616a, y: 0xebcb8b, o: 0xd08770,
  c: 0x8a5a2b, C: 0x6b4420, i: 0xb7e3f5, I: 0x88c0d0, a: 0x4f8fd6, A: 0x3a6fb0,
  e: 0xa3be8c, E: 0x6f8f55, m: 0x7a7f8c, n: 0x2b2f38,
};

export const SPRITES: Readonly<Record<string, readonly string[]>> = {
  air: ['gggggggg', 'gggggggg', 'gggggggg', 'gggggggg', 'gggggggg', 'gggggggg', 'gggggggg', 'gggggggg'],
  wall: ['wwwwwwwW', 'wWWWWWWW', 'wWwwwWWW', 'wWWWWWWW', 'wwwwwwwW', 'WWWWwWWW', 'WWWWwWWW', 'WWWWWWWW'],
  water: ['aaaaaaaa', 'aAaaaaAa', 'aaaaaaaa', 'aaaAaaaa', 'aaaaaaaa', 'aAaaaaAa', 'aaaaaaaa', 'aaaaAaaa'],
  player: ['..yyyy..', '..ssss..', '..sksk..', '..ssss..', '.bbbbbb.', '.sbbbbs.', '..bbbb..', '..b..b..'],
  crate: ['CCCCCCCC', 'CccccccC', 'CcCccCcC', 'CccCCccC', 'CccCCccC', 'CcCccCcC', 'CccccccC', 'CCCCCCCC'],
  ice: ['IIIIIIII', 'IiiiiiiI', 'IiIiiiiI', 'IiiIiiiI', 'IiiiiiiI', 'IiiiiIiI', 'IiiiiiiI', 'IIIIIIII'],
  exit: ['.eeeeee.', 'eEEEEEEe', 'eE....Ee', 'eE....Ee', 'eE....Ee', 'eE..e.Ee', 'eE....Ee', 'eE....Ee'],
  valveClosed: ['........', '...rr...', '.rrrrrr.', '...rr...', '...mm...', '...mm...', '..mmmm..', '.mmmmmm.'],
  valveOpen: ['........', '...ee...', '..e..e..', '...ee...', '...mm...', '...mm...', '..mmmm..', '.mmmmmm.'],
  fireLit: ['...y....', '..yoy...', '..oyo.y.', '.oyyyoo.', '.oyrryo.', '..orro..', '.nnnnnn.', '..nnnn..'],
  fireUnlit: ['........', '........', '........', '........', '...mm...', '..mnnm..', '.nnnnnn.', '..nnnn..'],
};

export function generateTextures(scene: Phaser.Scene): void {
  for (const [key, rows] of Object.entries(SPRITES)) {
    const g = scene.add.graphics();
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const color = PALETTE[ch];
        if (color === undefined) return;
        g.fillStyle(color, 1);
        g.fillRect(x, y, 1, 1);
      });
    });
    g.generateTexture(key, TILE, TILE);
    g.destroy();
  }
}
