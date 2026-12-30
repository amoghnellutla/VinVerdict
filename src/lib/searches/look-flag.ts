/** "Have a look" is on for the owner; HAVE_A_LOOK=off (Vercel, or .env.local) puts the board, the deep checks' order and the page re-reads back as they were. */
export const LOOK_ON = process.env.HAVE_A_LOOK !== "off";
