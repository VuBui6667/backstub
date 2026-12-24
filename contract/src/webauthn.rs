//! Checks a passkey signature (WebAuthn assertion over P-256).

use soroban_sdk::{contracttype, panic_with_error, Bytes, BytesN, Env, Vec};

use crate::Error;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Assertion {
    /// Position of the signing key in the stub's key list.
    pub key: u32,
    pub auth_data: Bytes,
    pub client_data: Bytes,
    /// r and s, 32 bytes each, with s in the lower half of the curve order.
    pub signature: BytesN<64>,
}

/// The WebAuthn spec fixes how browsers serialize the start of this JSON, so
/// comparing the prefix byte for byte is enough and avoids parsing it.
const HEAD: &[u8; 36] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";
const USER_PRESENT: u8 = 0x01;
const USER_VERIFIED: u8 = 0x04;

pub fn verify(env: &Env, keys: &Vec<BytesN<65>>, challenge: &BytesN<32>, sig: &Assertion) {
    let key = keys
        .get(sig.key)
        .unwrap_or_else(|| panic_with_error!(env, Error::WrongKey));

    let mut want = Bytes::from_array(env, HEAD);
    want.extend_from_array(&base64url(&challenge.to_array()));
    want.push_back(b'"');
    if sig.client_data.len() < want.len() || sig.client_data.slice(..want.len()) != want {
        panic_with_error!(env, Error::WrongRequest);
    }

    // rpIdHash (32) | flags (1) | counter (4)
    let need = USER_PRESENT | USER_VERIFIED;
    if sig.auth_data.len() < 37 || sig.auth_data.get(32).unwrap_or(0) & need != need {
        panic_with_error!(env, Error::NotApproved);
    }

    let mut signed = sig.auth_data.clone();
    signed.append(&env.crypto().sha256(&sig.client_data).to_bytes().into());
    let digest = env.crypto().sha256(&signed);
    env.crypto().secp256r1_verify(&key, &digest, &sig.signature);
}

/// 32 bytes to 43 characters, no padding.
fn base64url(data: &[u8; 32]) -> [u8; 43] {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = [0u8; 43];
    let (mut acc, mut bits, mut n) = (0u32, 0u32, 0usize);
    for b in data {
        acc = (acc << 8) | *b as u32;
        bits += 8;
        while bits >= 6 {
            bits -= 6;
            out[n] = ABC[((acc >> bits) & 63) as usize];
            n += 1;
        }
        acc &= (1 << bits) - 1;
    }
    out[n] = ABC[((acc << (6 - bits)) & 63) as usize];
    out
}
