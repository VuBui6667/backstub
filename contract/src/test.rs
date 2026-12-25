extern crate std;

use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{storage::{Instance as _, Persistent as _}, Address as _, Ledger, MockAuth, MockAuthInvoke, MuxedAddress as _},
    IntoVal,
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, MuxedAddress,
};
use std::{format, string::String, vec::Vec as StdVec};

use crate::{Assertion, Backstub, BackstubClient, Error, Key, RECLAIM_AFTER};

const PAID: i128 = 120_0000000;

struct World {
    env: Env,
    shop: Address,
    token: Address,
    contract: Address,
    maya: SigningKey,
    id: BytesN<32>,
}

fn public(env: &Env, k: &SigningKey) -> BytesN<65> {
    let p = k.verifying_key().to_encoded_point(false);
    BytesN::from_array(env, p.as_bytes().try_into().unwrap())
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    let shop = Address::generate(&env);
    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer).address();
    StellarAssetClient::new(&env, &token).mint(&shop, &(PAID * 10));
    let contract = env.register(Backstub, (&token,));
    let maya = SigningKey::from_slice(&[7; 32]).unwrap();
    let id = BackstubClient::new(&env, &contract).open(
        &shop,
        &BytesN::from_array(&env, &[1; 32]),
        &PAID,
        &public(&env, &maya),
    );
    World { env, shop, token, contract, maya, id }
}

fn b64(data: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..=c.len() {
            s.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    s
}

impl World {
    fn c(&self) -> BackstubClient<'_> {
        BackstubClient::new(&self.env, &self.contract)
    }
    fn refund(&self, id: &BytesN<32>, amount: &i128) {
        self.c().refund(id, amount, &self.c().stub(id).refunded);
    }
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(a)
    }
    /// Signs the way an authenticator does.
    fn sign_raw(&self, k: &SigningKey, key: u32, ask: &BytesN<32>, kind: &str, flags: u8) -> Assertion {
        let client = format!(
            "{{\"type\":\"{kind}\",\"challenge\":\"{}\",\"origin\":\"https://backstub.example\",\"crossOrigin\":false}}",
            b64(&ask.to_array())
        );
        let mut auth: StdVec<u8> = Sha256::digest(b"backstub.example").to_vec();
        auth.push(flags);
        auth.extend([0, 0, 0, 0]);
        let mut signed = auth.clone();
        signed.extend(Sha256::digest(client.as_bytes()));
        let s: Signature = k.sign_prehash(&Sha256::digest(&signed)).unwrap();
        let s = s.normalize_s().unwrap_or(s);
        Assertion {
            key,
            auth_data: Bytes::from_slice(&self.env, &auth),
            client_data: Bytes::from_slice(&self.env, client.as_bytes()),
            signature: BytesN::from_array(&self.env, &s.to_bytes().into()),
        }
    }
    fn sign(&self, k: &SigningKey, key: u32, ask: &BytesN<32>) -> Assertion {
        self.sign_raw(k, key, ask, "webauthn.get", 0x05)
    }
    fn dest(&self) -> MuxedAddress {
        Address::generate(&self.env).into()
    }
}

#[test]
fn full_refund_reaches_the_buyer() {
    let w = world();
    w.refund(&w.id, &PAID);
    assert_eq!(w.bal(&w.contract), PAID);
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));
    w.c().collect(&w.id, &to, &PAID, &sig);
    assert_eq!(w.bal(&to.address()), PAID);
    assert_eq!(w.bal(&w.contract), 0);
}

#[test]
fn partial_refunds_add_up_and_stop_at_the_order_amount() {
    let w = world();
    w.refund(&w.id, &(PAID / 2));
    w.refund(&w.id, &(PAID / 2));
    assert_eq!(w.c().try_refund(&w.id, &1, &w.c().stub(&w.id).refunded), Err(Ok(Error::MoreThanPaid.into())));
    assert_eq!(w.bal(&w.contract), PAID);
}

#[test]
fn refund_and_collect_twice() {
    let w = world();
    for _ in 0..2 {
        w.refund(&w.id, &(PAID / 2));
        let to = w.dest();
        let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &(PAID / 2)));
        w.c().collect(&w.id, &to, &(PAID / 2), &sig);
        assert_eq!(w.bal(&to.address()), PAID / 2);
    }
    assert_eq!(w.c().try_refund(&w.id, &1, &w.c().stub(&w.id).refunded), Err(Ok(Error::MoreThanPaid.into())));
}

#[test]
fn oversized_and_nonsense_refunds_are_blocked() {
    let w = world();
    assert_eq!(w.c().try_refund(&w.id, &(PAID * 10), &w.c().stub(&w.id).refunded), Err(Ok(Error::MoreThanPaid.into())));
    assert_eq!(w.c().try_refund(&w.id, &i128::MAX, &w.c().stub(&w.id).refunded), Err(Ok(Error::MoreThanPaid.into())));
    assert_eq!(w.c().try_refund(&w.id, &0, &w.c().stub(&w.id).refunded), Err(Ok(Error::BadAmount.into())));
    assert_eq!(w.c().try_refund(&w.id, &-5, &w.c().stub(&w.id).refunded), Err(Ok(Error::BadAmount.into())));
}

#[test]
fn employee_cannot_swap_the_destination() {
    let w = world();
    w.refund(&w.id, &PAID);
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &w.dest(), &PAID));
    let theirs = w.dest();
    assert_eq!(
        w.c().try_collect(&w.id, &theirs, &PAID, &sig),
        Err(Ok(Error::WrongRequest.into()))
    );
}

#[test]
fn another_passkey_cannot_collect() {
    let w = world();
    w.refund(&w.id, &PAID);
    let thief = SigningKey::from_slice(&[9; 32]).unwrap();
    let to = w.dest();
    let ask = w.c().collect_challenge(&w.id, &to, &PAID);
    assert!(w.c().try_collect(&w.id, &to, &PAID, &w.sign(&thief, 0, &ask)).is_err());
    assert_eq!(
        w.c().try_collect(&w.id, &to, &PAID, &w.sign(&thief, 1, &ask)),
        Err(Ok(Error::WrongKey.into()))
    );
    assert_eq!(w.bal(&w.contract), PAID);
}

#[test]
fn a_signature_works_once_even_after_a_new_refund() {
    let w = world();
    w.refund(&w.id, &(PAID / 2));
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &(PAID / 2)));
    w.c().collect(&w.id, &to, &(PAID / 2), &sig);
    assert_eq!(
        w.c().try_collect(&w.id, &to, &(PAID / 2), &sig),
        Err(Ok(Error::NothingToCollect.into()))
    );
    w.refund(&w.id, &(PAID / 2));
    assert_eq!(
        w.c().try_collect(&w.id, &to, &(PAID / 2), &sig),
        Err(Ok(Error::WrongRequest.into()))
    );
}

#[test]
fn a_signature_for_one_stub_does_not_open_another() {
    let w = world();
    let other = w.c().open(&w.shop, &BytesN::from_array(&w.env, &[2; 32]), &PAID, &public(&w.env, &w.maya));
    w.refund(&w.id, &PAID);
    w.refund(&other, &PAID);
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));
    assert_eq!(
        w.c().try_collect(&other, &to, &PAID, &sig),
        Err(Ok(Error::WrongRequest.into()))
    );
}

#[test]
fn the_memo_id_is_part_of_what_is_signed() {
    let w = world();
    w.refund(&w.id, &PAID);
    let exchange = w.env.register_stellar_asset_contract_v2(w.shop.clone()).issuer().address();
    let mine = MuxedAddress::new(exchange.clone(), 555001);
    let other = MuxedAddress::new(exchange.clone(), 555002);
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &mine, &PAID));
    assert_eq!(
        w.c().try_collect(&w.id, &other, &PAID, &sig),
        Err(Ok(Error::WrongRequest.into()))
    );
    let bare: MuxedAddress = exchange.into();
    assert_eq!(
        w.c().try_collect(&w.id, &bare, &PAID, &sig),
        Err(Ok(Error::WrongRequest.into()))
    );
}

#[test]
fn signing_up_or_skipping_the_fingerprint_is_not_approval() {
    let w = world();
    w.refund(&w.id, &PAID);
    let to = w.dest();
    let ask = w.c().collect_challenge(&w.id, &to, &PAID);
    let s = w.sign_raw(&w.maya, 0, &ask, "webauthn.create", 0x05);
    assert_eq!(w.c().try_collect(&w.id, &to, &PAID, &s), Err(Ok(Error::WrongRequest.into())));
    for flags in [0x00, 0x01, 0x04] {
        let s = w.sign_raw(&w.maya, 0, &ask, "webauthn.get", flags);
        assert_eq!(w.c().try_collect(&w.id, &to, &PAID, &s), Err(Ok(Error::NotApproved.into())));
    }
}

#[test]
fn a_spare_passkey_needs_the_first_one() {
    let w = world();
    w.refund(&w.id, &PAID);
    let spare = SigningKey::from_slice(&[8; 32]).unwrap();
    let pk = public(&w.env, &spare);
    let ask = w.c().add_key_challenge(&w.id, &pk);
    assert!(w.c().try_add_key(&w.id, &pk, &w.sign(&spare, 0, &ask)).is_err());
    w.c().add_key(&w.id, &pk, &w.sign(&w.maya, 0, &ask));

    let to = w.dest();
    let ask = w.c().collect_challenge(&w.id, &to, &PAID);
    w.c().collect(&w.id, &to, &PAID, &w.sign(&spare, 1, &ask));
    assert_eq!(w.bal(&to.address()), PAID);
}

#[test]
fn only_three_passkeys_fit() {
    let w = world();
    for (n, ok) in [(20u8, true), (21, true), (22, false)] {
        let pk = public(&w.env, &SigningKey::from_slice(&[n; 32]).unwrap());
        let ask = w.c().add_key_challenge(&w.id, &pk);
        let r = w.c().try_add_key(&w.id, &pk, &w.sign(&w.maya, 0, &ask));
        assert_eq!(r.is_ok(), ok);
    }
}

#[test]
fn shop_gets_it_back_only_after_90_days() {
    let w = world();
    w.env.ledger().set_timestamp(1_000);
    w.refund(&w.id, &PAID);
    w.env.ledger().set_timestamp(1_000 + RECLAIM_AFTER - 1);
    assert_eq!(w.c().try_reclaim(&w.id), Err(Ok(Error::TooEarly.into())));
    w.env.ledger().set_timestamp(1_000 + RECLAIM_AFTER);
    let before = w.bal(&w.shop);
    w.c().reclaim(&w.id);
    assert_eq!(w.bal(&w.shop), before + PAID);
    // and can still refund the buyer again later
    w.refund(&w.id, &PAID);
}

#[test]
fn an_order_has_one_stub_and_its_key_cannot_be_replaced() {
    let w = world();
    let thief = SigningKey::from_slice(&[9; 32]).unwrap();
    let r = w.c().try_open(&w.shop, &BytesN::from_array(&w.env, &[1; 32]), &PAID, &public(&w.env, &thief));
    assert_eq!(r, Err(Ok(Error::StubExists.into())));
}

#[test]
fn only_the_shop_can_open_refund_and_reclaim() {
    let w = world();
    w.refund(&w.id, &1);
    w.env.ledger().set_timestamp(RECLAIM_AFTER * 2);
    w.env.set_auths(&[]);
    let pk = public(&w.env, &w.maya);
    assert!(w.c().try_open(&w.shop, &BytesN::from_array(&w.env, &[3; 32]), &PAID, &pk).is_err());
    assert!(w.c().try_refund(&w.id, &1, &w.c().stub(&w.id).refunded).is_err());
    assert!(w.c().try_reclaim(&w.id).is_err());
}

#[test]
fn collecting_needs_no_account_from_the_buyer() {
    let w = world();
    w.refund(&w.id, &PAID);
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));
    w.env.set_auths(&[]);
    w.c().collect(&w.id, &to, &PAID, &sig);
    assert_eq!(w.bal(&to.address()), PAID);
}

#[test]
fn one_buyer_cannot_reach_another_buyers_money() {
    let w = world();
    let other = w.c().open(&w.shop, &BytesN::from_array(&w.env, &[2; 32]), &PAID, &public(&w.env, &SigningKey::from_slice(&[9; 32]).unwrap()));
    w.refund(&w.id, &(PAID / 2));
    w.refund(&other, &PAID);
    let to = w.dest();
    for amount in [PAID / 2 + 1, PAID, 0, -1] {
        let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &amount));
        assert_eq!(w.c().try_collect(&w.id, &to, &amount, &sig), Err(Ok(Error::BadAmount.into())));
    }
}

#[test]
fn a_late_refund_does_not_spoil_a_signature() {
    let w = world();
    w.refund(&w.id, &(PAID / 2));
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &(PAID / 2)));
    w.refund(&w.id, &1);
    w.c().collect(&w.id, &to, &(PAID / 2), &sig);
    assert_eq!(w.bal(&to.address()), PAID / 2);
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &1));
    w.c().collect(&w.id, &to, &1, &sig);
    assert_eq!(w.bal(&w.contract), 0);
}

#[test]
fn a_signature_is_tied_to_one_contract_and_one_network() {
    let w = world();
    w.refund(&w.id, &PAID);
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));

    let twin = w.env.register(Backstub, (&w.token,));
    let twin = BackstubClient::new(&w.env, &twin);
    let id = twin.open(&w.shop, &BytesN::from_array(&w.env, &[1; 32]), &PAID, &public(&w.env, &w.maya));
    assert_eq!(id, w.id);
    twin.refund(&id, &PAID, &0);
    assert_eq!(twin.try_collect(&id, &to, &PAID, &sig), Err(Ok(Error::WrongRequest.into())));

    w.env.ledger().with_mut(|l| l.network_id = [9; 32]);
    assert_eq!(w.c().try_collect(&w.id, &to, &PAID, &sig), Err(Ok(Error::WrongRequest.into())));
}

#[test]
fn an_approval_for_a_key_cannot_be_reused_or_doubled() {
    let w = world();
    let pk = public(&w.env, &SigningKey::from_slice(&[8; 32]).unwrap());
    let sig = w.sign(&w.maya, 0, &w.c().add_key_challenge(&w.id, &pk));
    w.c().add_key(&w.id, &pk, &sig);
    assert_eq!(w.c().stub(&w.id).nonce, 1);
    assert_eq!(w.c().try_add_key(&w.id, &pk, &sig), Err(Ok(Error::BadKey.into())));
    let third = public(&w.env, &SigningKey::from_slice(&[6; 32]).unwrap());
    assert_eq!(w.c().try_add_key(&w.id, &third, &sig), Err(Ok(Error::WrongRequest.into())));
}

#[test]
fn an_old_approval_dies_when_the_shop_reclaims() {
    let w = world();
    w.refund(&w.id, &PAID);
    let to = w.dest();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));
    w.env.ledger().set_timestamp(RECLAIM_AFTER);
    w.c().reclaim(&w.id);
    w.refund(&w.id, &PAID);
    assert_eq!(w.c().try_collect(&w.id, &to, &PAID, &sig), Err(Ok(Error::WrongRequest.into())));
}

#[test]
fn each_refund_starts_the_90_days_again() {
    let w = world();
    let day = RECLAIM_AFTER / 90;
    w.env.ledger().set_timestamp(1);
    w.refund(&w.id, &(PAID / 2));
    w.env.ledger().set_timestamp(80 * day);
    w.refund(&w.id, &(PAID / 2));
    w.env.ledger().set_timestamp(100 * day);
    assert_eq!(w.c().try_reclaim(&w.id), Err(Ok(Error::TooEarly.into())));
    w.env.ledger().set_timestamp(170 * day);
    w.c().reclaim(&w.id);
}

#[test]
fn malformed_keys_are_refused() {
    let w = world();
    let bad = BytesN::from_array(&w.env, &[2; 65]);
    let r = w.c().try_open(&w.shop, &BytesN::from_array(&w.env, &[5; 32]), &PAID, &bad);
    assert_eq!(r, Err(Ok(Error::BadKey.into())));
    let sig = w.sign(&w.maya, 0, &w.c().add_key_challenge(&w.id, &bad));
    assert_eq!(w.c().try_add_key(&w.id, &bad, &sig), Err(Ok(Error::BadKey.into())));
}

#[test]
fn money_cannot_be_sent_to_the_contract_itself() {
    let w = world();
    w.refund(&w.id, &PAID);
    let to: MuxedAddress = w.contract.clone().into();
    let sig = w.sign(&w.maya, 0, &w.c().collect_challenge(&w.id, &to, &PAID));
    assert_eq!(w.c().try_collect(&w.id, &to, &PAID, &sig), Err(Ok(Error::BadDestination.into())));
}

#[test]
fn another_shop_cannot_act_on_the_stub() {
    let w = world();
    w.refund(&w.id, &PAID);
    w.env.ledger().set_timestamp(RECLAIM_AFTER * 2);
    let rival = Address::generate(&w.env);
    let auth = |name: &'static str, args| {
        w.env.mock_auths(&[MockAuth {
            address: &rival,
            invoke: &MockAuthInvoke { contract: &w.contract, fn_name: name, args, sub_invokes: &[] },
        }]);
    };
    auth("reclaim", (&w.id,).into_val(&w.env));
    assert!(w.c().try_reclaim(&w.id).is_err());
    auth("refund", (&w.id, 1i128).into_val(&w.env));
    assert!(w.c().try_refund(&w.id, &1, &w.c().stub(&w.id).refunded).is_err());
}

#[test]
fn a_stub_is_kept_well_past_its_90_days() {
    let w = world();
    w.refund(&w.id, &PAID);
    let day = 17_280;
    w.env.as_contract(&w.contract, || {
        let max = w.env.storage().max_ttl();
        assert_eq!(w.env.storage().persistent().get_ttl(&Key::Stub(w.id.clone())), max);
        assert_eq!(w.env.storage().instance().get_ttl(), 30 * day);
    });
}

#[test]
fn a_repeated_refund_pays_once() {
    let w = world();
    let half = PAID / 2;
    w.c().refund(&w.id, &half, &0);
    assert_eq!(w.c().try_refund(&w.id, &half, &0), Err(Ok(Error::AlreadyRefunded.into())));
    assert_eq!(w.c().stub(&w.id).refunded, half);
    assert_eq!(w.bal(&w.contract), half);
    w.c().refund(&w.id, &half, &half);
    assert_eq!(w.c().stub(&w.id).refunded, PAID);
}
