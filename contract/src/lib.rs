//! Backstub: a refund only the buyer can collect.
//!
//! A shop opens a stub for an order and locks it to the buyer's passkey. Refunds
//! are paid into the stub. Only a signature from that passkey can move the money
//! out, and the signature covers the exact destination and amount.
//!
//! There is no admin and no upgrade entry point.
#![no_std]

mod webauthn;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    vec, Address, Bytes, BytesN, Env, MuxedAddress, Vec,
};
pub use webauthn::Assertion;

/// A refund nobody collects can go back to the shop after this long.
pub const RECLAIM_AFTER: u64 = 90 * 24 * 60 * 60;
/// The buyer's first passkey plus two spares.
pub const MAX_KEYS: u32 = 3;

/// Ledgers in a day, at five seconds each.
const DAY: u32 = 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    StubExists = 1,
    NoStub = 2,
    BadAmount = 3,
    MoreThanPaid = 4,
    NothingToCollect = 5,
    WrongKey = 6,
    WrongRequest = 7,
    NotApproved = 8,
    TooManyKeys = 9,
    TooEarly = 10,
    BadKey = 11,
    BadDestination = 12,
    AlreadyRefunded = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stub {
    pub shop: Address,
    /// The order amount, as the shop declared it at checkout. Refunds can never
    /// add up to more than this.
    pub paid: i128,
    pub refunded: i128,
    pub collected: i128,
    pub last_refund: u64,
    /// Goes up with every signed action, so a signature works once.
    pub nonce: u32,
    /// Uncompressed P-256 public keys of the buyer's passkeys.
    pub keys: Vec<BytesN<65>>,
}

#[contracttype]
pub enum Key {
    Token,
    Stub(BytesN<32>),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub shop: Address,
    pub paid: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
    pub total: i128,
}

#[contractevent]
pub struct Collected {
    #[topic]
    pub id: BytesN<32>,
    pub to: Address,
    pub to_muxed_id: Option<u64>,
    pub amount: i128,
}

#[contractevent]
pub struct KeyAdded {
    #[topic]
    pub id: BytesN<32>,
    pub key: BytesN<65>,
}

#[contractevent]
pub struct Reclaimed {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
}

#[contract]
pub struct Backstub;

#[contractimpl]
impl Backstub {
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&Key::Token, &token);
    }

    /// The shop opens a stub at checkout. `order` is a hash of the shop's order
    /// number. The amount and the buyer's key are fixed from here on.
    pub fn open(
        env: Env,
        shop: Address,
        order: BytesN<32>,
        paid: i128,
        key: BytesN<65>,
    ) -> BytesN<32> {
        shop.require_auth();
        if paid <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        check_key(&env, &key);
        let id = Self::stub_id(env.clone(), shop.clone(), order);
        if env.storage().persistent().has(&Key::Stub(id.clone())) {
            panic_with_error!(&env, Error::StubExists);
        }
        let stub = Stub {
            shop: shop.clone(),
            paid,
            refunded: 0,
            collected: 0,
            last_refund: 0,
            nonce: 0,
            keys: vec![&env, key],
        };
        save(&env, &id, &stub);
        Opened {
            id: id.clone(),
            shop,
            paid,
        }
        .publish(&env);
        id
    }

    /// The shop pays a full or partial refund into the stub. `before` is the
    /// total refunded so far, as the shop knows it. A repeat of a refund that
    /// already went through no longer fits, so retrying can't pay twice.
    pub fn refund(env: Env, id: BytesN<32>, amount: i128, before: i128) {
        let mut stub = load(&env, &id);
        stub.shop.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if before != stub.refunded {
            panic_with_error!(&env, Error::AlreadyRefunded);
        }
        if amount > stub.paid - stub.refunded {
            panic_with_error!(&env, Error::MoreThanPaid);
        }
        stub.refunded += amount;
        stub.last_refund = env.ledger().timestamp();
        save(&env, &id, &stub);
        token(&env).transfer(&stub.shop, env.current_contract_address(), &amount);
        Refunded {
            id,
            amount,
            total: stub.refunded,
        }
        .publish(&env);
    }

    /// Sends `amount` from the stub to `to`. Anyone may submit this, but the
    /// buyer's passkey must have signed this destination and this amount. A new
    /// refund arriving in between doesn't spoil a signature already given.
    pub fn collect(env: Env, id: BytesN<32>, to: MuxedAddress, amount: i128, sig: Assertion) {
        let mut stub = load(&env, &id);
        let left = stub.refunded - stub.collected;
        if left == 0 {
            panic_with_error!(&env, Error::NothingToCollect);
        }
        // All stubs share one balance, so this line also keeps buyers apart.
        if amount <= 0 || amount > left {
            panic_with_error!(&env, Error::BadAmount);
        }
        if to.address() == env.current_contract_address() {
            panic_with_error!(&env, Error::BadDestination);
        }
        let ask = Self::collect_challenge(env.clone(), id.clone(), to.clone(), amount);
        webauthn::verify(&env, &stub.keys, &ask, &sig);

        stub.collected += amount;
        stub.nonce += 1;
        save(&env, &id, &stub);
        token(&env).transfer(&env.current_contract_address(), &to, &amount);
        Collected {
            id,
            to: to.address(),
            to_muxed_id: to.id(),
            amount,
        }
        .publish(&env);
    }

    /// The buyer adds a spare passkey, signed by one already on the stub.
    pub fn add_key(env: Env, id: BytesN<32>, key: BytesN<65>, sig: Assertion) {
        let mut stub = load(&env, &id);
        if stub.keys.len() >= MAX_KEYS {
            panic_with_error!(&env, Error::TooManyKeys);
        }
        check_key(&env, &key);
        if stub.keys.contains(&key) {
            panic_with_error!(&env, Error::BadKey);
        }
        let ask = Self::add_key_challenge(env.clone(), id.clone(), key.clone());
        webauthn::verify(&env, &stub.keys, &ask, &sig);
        stub.keys.push_back(key.clone());
        stub.nonce += 1;
        save(&env, &id, &stub);
        KeyAdded { id, key }.publish(&env);
    }

    /// If the buyer never collects, the shop can take the money back 90 days
    /// after the last refund, so a lost passkey does not lock it forever.
    pub fn reclaim(env: Env, id: BytesN<32>) {
        let mut stub = load(&env, &id);
        stub.shop.require_auth();
        let left = stub.refunded - stub.collected;
        if left == 0 {
            panic_with_error!(&env, Error::NothingToCollect);
        }
        if env.ledger().timestamp() < stub.last_refund + RECLAIM_AFTER {
            panic_with_error!(&env, Error::TooEarly);
        }
        stub.refunded = stub.collected;
        stub.nonce += 1;
        save(&env, &id, &stub);
        token(&env).transfer(&env.current_contract_address(), &stub.shop, &left);
        Reclaimed { id, amount: left }.publish(&env);
    }

    pub fn stub(env: Env, id: BytesN<32>) -> Stub {
        load(&env, &id)
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }

    pub fn stub_id(env: Env, shop: Address, order: BytesN<32>) -> BytesN<32> {
        let mut b = shop.to_string().to_bytes();
        b.append(&order.into());
        env.crypto().sha256(&b).to_bytes()
    }

    /// What the passkey signs to collect: this network, this contract, this
    /// stub, this turn, this amount and this destination.
    pub fn collect_challenge(
        env: Env,
        id: BytesN<32>,
        to: MuxedAddress,
        amount: i128,
    ) -> BytesN<32> {
        let mut b = preamble(&env, b"backstub:collect:v1", &id);
        b.extend_from_array(&amount.to_be_bytes());
        b.append(&to.to_strkey().to_bytes());
        env.crypto().sha256(&b).to_bytes()
    }

    pub fn add_key_challenge(env: Env, id: BytesN<32>, key: BytesN<65>) -> BytesN<32> {
        let mut b = preamble(&env, b"backstub:add_key:v1", &id);
        b.append(&key.into());
        env.crypto().sha256(&b).to_bytes()
    }
}

fn preamble(env: &Env, tag: &[u8; 19], id: &BytesN<32>) -> Bytes {
    let mut b = Bytes::from_array(env, tag);
    b.append(&env.ledger().network_id().into());
    b.append(&env.current_contract_address().to_string().to_bytes());
    b.append(&id.clone().into());
    b.extend_from_array(&load(env, id).nonce.to_be_bytes());
    b
}

/// Only checks the format. A made-up key can't sign, so its stub can't be
/// collected, and the money goes back to the shop after 90 days.
fn check_key(env: &Env, key: &BytesN<65>) {
    if key.get(0) != Some(4) {
        panic_with_error!(env, Error::BadKey);
    }
}

fn token(env: &Env) -> token::TokenClient<'_> {
    token::TokenClient::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

fn load(env: &Env, id: &BytesN<32>) -> Stub {
    env.storage()
        .persistent()
        .get(&Key::Stub(id.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::NoStub))
}

fn save(env: &Env, id: &BytesN<32>, stub: &Stub) {
    let key = Key::Stub(id.clone());
    let max = env.storage().max_ttl();
    env.storage().persistent().set(&key, stub);
    env.storage().persistent().extend_ttl(&key, max / 2, max);
    // The contract itself is kept a month ahead. Renting it for longer would land
    // the whole bill on whoever happens to call first.
    env.storage().instance().extend_ttl(DAY * 7, DAY * 30);
}

#[cfg(test)]
mod test;
