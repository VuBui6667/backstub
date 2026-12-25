/** Asks Stellar's test network to fund an account. It's often busy for a moment, so this tries a few times. */
export async function friendbot(address) {
  if (!(await fund(address))) return false;
  // Horizon hears of a new account a moment later, and says "Not Found" until then.
  for (let i = 0; i < 15; i++) {
    const r = await fetch('https://horizon-testnet.stellar.org/accounts/' + address).catch(() => null);
    if (r?.ok) return true;
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}
async function fund(address) {
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise(r => setTimeout(r, i * 2000));
    const r = await fetch('https://friendbot.stellar.org?addr=' + address).catch(() => null);
    // A 400 on a later try means an earlier one funded it after all.
    if (r?.ok || (i && r?.status === 400)) return true;
  }
  return false;
}
