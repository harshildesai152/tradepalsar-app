"use client";

/**
 * The parts of the app that exist only for real accounts: sign-in and security, the AP's team, invitations by
 * email, questions to Trade Pulsar, and push on this device. DeskPage hands them to <TradePulsar parts={PARTS} />,
 * so the main screen file still runs alone as a demo. The server checks every request again.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { codesText, saveText } from "@/components/shell/RecoveryCodes";
import { get, patch, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { canInstall, install, onInstallChange } from "@/lib/install";
import { currentSubscription, disablePush, enablePush, pushSupport } from "@/lib/push";
import { Avatar, Badge, Card, ConfirmButton, Field, Icon, Modal, fmtDay, fmtWhen, useApp } from "./TradePulsar";

/** Runs a request. The server's words are shown when it is refused. Gives the answer, or null. */
function useAsk() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = useCallback(async (job) => {
    setBusy(true);
    setError("");
    try { return (await job()) ?? {}; } catch (e) { setError(e.message); return null; } finally { setBusy(false); }
  }, []);
  return { ask, busy, error, setError };
}
const Problem = ({ text }) => (text ? <p className="tp-errors" role="alert">{text}</p> : null);

/** A list from the API that can be read again. null while loading. */
function useList(path) {
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState("");
  const load = useCallback(() => get(path).then((x) => { setList(x); setFailed(""); }).catch((e) => setFailed(e.message)), [path]);
  useEffect(() => { load(); }, [load]);
  return { list, failed, load };
}

const useCopy = () => {
  const { toast } = useApp();
  return async (text) => { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Could not copy. Select the text and copy it.", "error"); } };
};

/* ---- sign-in and security ---- */

function PasswordModal({ onClose }) {
  const { toast } = useApp();
  const { acceptTokens } = useAuth();
  const { ask, busy, error, setError } = useAsk();
  const [f, setF] = useState({ old: "", next: "", again: "" });
  const field = (k, label, hint, autoComplete) => (
    <Field label={label} hint={hint}><input type="password" autoComplete={autoComplete} maxLength={128} value={f[k]} onChange={(ev) => setF({ ...f, [k]: ev.target.value })} /></Field>
  );
  const save = async (ev) => {
    ev.preventDefault();
    if (f.next !== f.again) { setError("The two new passwords are not the same."); return; }
    const data = await ask(() => post("/api/auth/password", { current_password: f.old, new_password: f.next }));
    if (!data) return;
    await acceptTokens(data).catch(() => {});
    toast("Password changed. Other devices were signed out.");
    onClose();
  };
  return (
    <Modal title="Change password" onClose={onClose}>
      <form onSubmit={save}>
        {field("old", "Current password", null, "current-password")}
        {field("next", "New password", "10 or more: capital, small letter, number", "new-password")}
        {field("again", "New password again", null, "new-password")}
        <Problem text={error} />
        <div className="tp-foot"><button type="button" className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={busy || !f.old || f.next.length < 10 || !f.again}>Change password</button></div>
      </form>
    </Modal>
  );
}

function CodesModal({ onClose }) {
  const { loadMe } = useAuth();
  const { ask, busy, error } = useAsk();
  const copy = useCopy();
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState(null);
  const make = async (ev) => {
    ev.preventDefault();
    const data = await ask(() => post("/api/auth/mfa/recovery-codes", { password }));
    if (!data) return;
    setCodes(data.recovery_codes);
    loadMe().catch(() => {});
  };
  if (codes) {
    return (
      <Modal title="Your new recovery codes" onClose={onClose} footer={<button className="tp-btn primary" onClick={onClose}>I saved them</button>}>
        <p className="tp-note">Each code signs you in once if you lose your phone. They are shown only now. Older codes no longer work.</p>
        <ul className="tp-codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <div className="tp-foot start"><button className="tp-btn" onClick={() => copy(codesText(codes))}><Icon name="copy" /> Copy</button><button className="tp-btn" onClick={() => saveText("trade-pulsar-recovery-codes.txt", codesText(codes))}><Icon name="down" /> Download</button></div>
      </Modal>
    );
  }
  return (
    <Modal title="New recovery codes" onClose={onClose}>
      <form onSubmit={make}>
        <p className="tp-note">The codes you saved before stop working.</p>
        <Field label="Your password"><input type="password" autoComplete="current-password" maxLength={128} value={password} onChange={(ev) => setPassword(ev.target.value)} /></Field>
        <Problem text={error} />
        <div className="tp-foot"><button type="button" className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={busy || !password}>Make new codes</button></div>
      </form>
    </Modal>
  );
}

/** "Chrome on Android" from what the browser says about itself */
function deviceName(agent = "") {
  const first = (pairs) => pairs.find(([re]) => re.test(agent))?.[1];
  const browser = first([[/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]) || "Browser";
  const system = first([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS/, "Mac"], [/Linux/, "Linux"]]);
  return system ? `${browser} on ${system}` : browser;
}

function DevicesModal({ onClose }) {
  const { toast } = useApp();
  const { acceptTokens } = useAuth();
  const { list, failed, load } = useList("/api/auth/sessions");
  const { ask, busy, error } = useAsk();
  const endOthers = async () => {
    const data = await ask(() => post("/api/auth/sessions/end-others"));
    if (!data) return;
    await acceptTokens(data).catch(() => {});
    toast("Every other device was signed out.");
    load();
  };
  return (
    <Modal title="Where you are signed in" onClose={onClose}
      footer={<><button className="tp-btn" onClick={onClose}>Back</button><ConfirmButton className="danger" disabled={busy || !list || list.length < 2} confirm="Tap again to sign them out" onConfirm={endOthers}>Sign out other devices</ConfirmButton></>}>
      {!list && !failed && <p className="tp-note">Loading</p>}
      {list && <ul className="tp-people">{list.map((x) => <li key={x.id}><div className="tx"><b>{deviceName(x.user_agent)}</b><small>Last used {fmtWhen(Date.parse(x.last_used))}{x.ip ? `, from ${x.ip}` : ""}</small></div>{x.here && <Badge cls="active">This device</Badge>}</li>)}</ul>}
      <p className="tp-note">See one that is not yours? Sign it out and change your password.</p>
      <Problem text={failed || error} />
    </Modal>
  );
}

function Security() {
  const { toast } = useApp();
  const { me } = useAuth();
  const { ask, busy } = useAsk();
  const [open, setOpen] = useState(null);
  const { user } = me;
  const confirmEmail = async () => {
    try { await post("/api/auth/email/send-link"); toast(`We sent a link to ${user.email}.`); } catch (e) { toast(e.message, "error"); }
  };
  const close = () => setOpen(null);
  return (
    <Card title="Sign-in and security">
      <ul className="tp-people">
        <li><div className="tx"><b>Email</b><small>{user.email}</small></div>{user.email_verified ? <Badge cls="win" icon="check">Confirmed</Badge> : <><Badge cls="pending">Not confirmed</Badge><button className="tp-btn" disabled={busy} onClick={() => ask(confirmEmail)}>Send link</button></>}</li>
        <li><div className="tx"><b>Password</b><small>Changing it signs out your other devices</small></div><button className="tp-btn" onClick={() => setOpen("password")}>Change</button></li>
        {user.mfa_enabled && <li><div className="tx"><b>Two-factor sign-in is on</b><small className={user.recovery_codes_left < 3 ? "neg" : ""}>{user.recovery_codes_left} recovery {user.recovery_codes_left === 1 ? "code" : "codes"} left, for a lost phone</small></div><button className="tp-btn" onClick={() => setOpen("codes")}>New codes</button></li>}
        <li><div className="tx"><b>Devices</b><small>See and end other sign-ins</small></div><button className="tp-btn" onClick={() => setOpen("devices")}>Show</button></li>
      </ul>
      {open === "password" && <PasswordModal onClose={close} />}
      {open === "codes" && <CodesModal onClose={close} />}
      {open === "devices" && <DevicesModal onClose={close} />}
    </Card>
  );
}

/* ---- invitations ---- */

const EMPTY = { name: "", email: "", channelIds: [] };
function InviteModal({ role, channels = [], first = EMPTY, onClose, onSent }) {
  const { ask, busy, error } = useAsk();
  const copy = useCopy();
  const [f, setF] = useState(first);
  const [sent, setSent] = useState(null);
  const send = async (ev) => {
    ev.preventDefault();
    const data = await ask(() => post("/api/broker/invitations", { full_name: f.name.trim(), email: f.email.trim(), role, group_ids: f.channelIds }));
    if (!data) return;
    setSent(data);
    onSent?.();
  };
  const toggle = (id) => setF({ ...f, channelIds: f.channelIds.includes(id) ? f.channelIds.filter((x) => x !== id) : [...f.channelIds, id] });
  if (sent) {
    return (
      <Modal title={sent.emailed ? "Invitation sent" : "Send this link yourself"} onClose={onClose} footer={<button className="tp-btn primary" onClick={onClose}>Done</button>}>
        <p className="tp-note">{sent.emailed ? `We sent it to ${f.email.trim()}. You can also share the link yourself.` : `Emails are not available right now. Send the link to ${f.name.trim()}, for example on WhatsApp.`} It works once, until {fmtDay(Date.parse(sent.expires_at))}.</p>
        <div className="tp-invite"><code className="long">{sent.invite_link}</code><button className="tp-btn" onClick={() => copy(sent.invite_link)}><Icon name="copy" /> Copy link</button></div>
        {role === "client" && <p className="tp-note">After they sign up, approve them under &quot;Waiting for approval&quot;.</p>}
      </Modal>
    );
  }
  return (
    <Modal title={role === "staff" ? "Invite to your team" : "Invite a client by email"} onClose={onClose}>
      <form onSubmit={send}>
        <Field label="Name"><input value={f.name} maxLength={120} autoComplete="off" onChange={(ev) => setF({ ...f, name: ev.target.value })} /></Field>
        <Field label="Email"><input type="email" value={f.email} maxLength={250} autoComplete="off" onChange={(ev) => setF({ ...f, email: ev.target.value })} /></Field>
        {channels.length > 0 && <div className="tp-field"><span>Channels<small>you can change them later</small></span>{channels.map((c) => <label key={c.id} className="tp-pick"><input type="checkbox" checked={f.channelIds.includes(c.id)} onChange={() => toggle(c.id)} /><b>{c.name}</b></label>)}</div>}
        {role === "staff" && <p className="tp-note">They can see your clients, channels and chats, and answer in your name. You choose below whether they may publish trades.</p>}
        <Problem text={error} />
        <div className="tp-foot"><button type="button" className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={busy || f.name.trim().length < 2 || !f.email.includes("@")}>Invite</button></div>
      </form>
    </Modal>
  );
}

/** Invitations that nobody has used yet, with a way to take them back or to make a new link */
function OpenInvitations({ list, load, onAgain }) {
  const { toast } = useApp();
  const withdraw = async (x) => { try { await post(`/api/broker/invitations/${x.id}/revoke`); toast("The link no longer works."); } catch (e) { toast(e.message, "error"); } load(); };
  return list.map((x) => (
    <li key={x.id}><Avatar text={x.full_name} round /><div className="tx"><b>{x.full_name}</b><small>{x.email}</small><small>{x.status === "expired" ? "The link has ended" : `Invited, the link works until ${fmtDay(Date.parse(x.expires_at))}`}</small></div>
      <button className="tp-btn" onClick={() => onAgain(x)}>New link</button>{x.status === "pending" && <ConfirmButton confirm="Tap again" onConfirm={() => withdraw(x)}>Withdraw</ConfirmButton>}</li>
  ));
}
const waiting = (list, role) => (list || []).filter((x) => x.role === role && ["pending", "expired"].includes(x.status));

/** In My Clients, below the invitation code */
function InviteByEmail({ channels }) {
  const { list, load } = useList("/api/broker/invitations");
  const [open, setOpen] = useState(null);
  const invited = waiting(list, "client");
  return (
    <>
      <div className="tp-foot start"><button className="tp-btn primary" onClick={() => setOpen(EMPTY)}><Icon name="send" /> Invite by email</button></div>
      {invited.length > 0 && <ul className="tp-people tp-invited"><OpenInvitations list={invited} load={load} onAgain={(x) => setOpen({ name: x.full_name, email: x.email, channelIds: [] })} /></ul>}
      {open && <InviteModal role="client" first={open} channels={channels} onSent={load} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ---- the AP's team ---- */

function Team() {
  const { toast } = useApp();
  const { me } = useAuth();
  const owner = me.member_role === "owner";
  const team = useList("/api/broker/team");
  const invitations = useList("/api/broker/invitations");
  const [open, setOpen] = useState(null);
  const change = async (id, body, done) => { try { await patch(`/api/broker/team/${id}`, body); toast(done); } catch (e) { toast(e.message, "error"); } team.load(); };
  const invited = waiting(invitations.list, "staff");
  return (
    <Card title="Team" action={owner && !team.failed && <button className="tp-btn" onClick={() => setOpen(EMPTY)}><Icon name="plus" /> Invite</button>}>
      {team.failed && <p className="tp-note">{me.tenant?.status === "pending" ? "You can add people after your verification is approved." : team.failed}</p>}
      {!team.list && !team.failed && <p className="tp-note">Loading</p>}
      {team.list && (
        <ul className="tp-people">
          {team.list.map((x) => (
            <li key={x.id}><Avatar text={x.full_name} round /><div className="tx"><b>{x.full_name}{x.id === me.user.id && " (you)"}</b><small>{x.email}</small><small>{x.role === "owner" ? "Owner" : x.status === "active" ? (x.can_publish ? "Can publish trades" : "Answers clients, can't publish trades") : "Removed"}</small></div>
              {owner && x.role === "staff" && <>
                {x.status === "active" && <button className="tp-btn" onClick={() => change(x.id, { can_publish: !x.can_publish }, x.can_publish ? "They can no longer publish trades." : "They can publish trades now.")}>{x.can_publish ? "Stop publishing" : "Allow publishing"}</button>}
                <ConfirmButton className={x.status === "active" ? "danger" : ""} confirm="Tap again" onConfirm={() => change(x.id, { status: x.status === "active" ? "suspended" : "active" }, x.status === "active" ? "Removed and signed out." : "Back in the team.")}>{x.status === "active" ? "Remove" : "Restore"}</ConfirmButton></>}
            </li>
          ))}
          {owner && <OpenInvitations list={invited} load={invitations.load} onAgain={(x) => setOpen({ name: x.full_name, email: x.email, channelIds: [] })} />}
        </ul>
      )}
      {open && <InviteModal role="staff" first={open} onSent={invitations.load} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/* ---- questions to Trade Pulsar ---- */

const TICKET = { open: ["pending", "Sent"], in_progress: ["active", "Being answered"], resolved: ["win", "Answered"] };
function Support() {
  const { toast } = useApp();
  const { list, load } = useList("/api/support/tickets");
  const { ask, busy, error } = useAsk();
  const [f, setF] = useState({ subject: "", text: "" });
  const send = async (ev) => {
    ev.preventDefault();
    if (!(await ask(() => post("/api/support/tickets", { kind: "support", subject: f.subject.trim(), body: f.text.trim() })))) return;
    toast("Sent. The answer comes as a notification.");
    setF({ subject: "", text: "" });
    load();
  };
  const mine = (list || []).filter((t) => t.mine);
  return (
    <Card title="Ask Trade Pulsar">
      <form onSubmit={send}>
        <Field label="Subject"><input value={f.subject} maxLength={160} placeholder="Room for more clients, a problem, an idea" onChange={(ev) => setF({ ...f, subject: ev.target.value })} /></Field>
        <Field label="Your question"><textarea rows={3} maxLength={4000} value={f.text} onChange={(ev) => setF({ ...f, text: ev.target.value })} /></Field>
        <Problem text={error} />
        <div className="tp-foot start"><button className="tp-btn primary" disabled={busy || f.subject.trim().length < 3 || f.text.trim().length < 5}>Send</button></div>
      </form>
      {mine.length > 0 && <div className="tp-stack tp-asked">{mine.map((t) => (
        <div key={t.id} className="tp-complaint"><header><b>{t.subject}</b><Badge cls={TICKET[t.status][0]}>{TICKET[t.status][1]}</Badge></header>
          <p><small>You, {fmtWhen(Date.parse(t.created_at))}</small>{t.body}</p>{t.resolution && <p><small>Trade Pulsar{t.resolved_at ? `, ${fmtWhen(Date.parse(t.resolved_at))}` : ""}</small>{t.resolution}</p>}</div>
      ))}</div>}
    </Card>
  );
}

/* ---- push on this device ---- */

function Push() {
  const { backend, toast } = useApp();
  const [state, setState] = useState(null); // { on, key, ...pushSupport() }
  const installable = useSyncExternalStore(onInstallChange, canInstall, () => false);
  useEffect(() => {
    let gone = false;
    Promise.all([backend.getPrefs().catch(() => ({})), currentSubscription().catch(() => null)])
      .then(([prefs, sub]) => { if (!gone) setState({ ...pushSupport(), key: prefs.vapid_public_key, on: Boolean(sub) && pushSupport().permission === "granted" }); });
    return () => { gone = true; };
  }, [backend]);
  if (!state) return null;
  const flip = async () => {
    try {
      if (state.on) await disablePush(); else await enablePush(state.key);
      setState({ ...state, on: !state.on });
      toast(state.on ? "Push is off on this device." : "Push notifications are on for this device.");
    } catch (e) { toast(e.message, "error"); }
  };
  const note = state.needsInstall ? "On an iPhone or iPad: tap Share in Safari, then Add to Home Screen. Open Trade Pulsar from there to turn on push."
    : !state.supported ? "This browser can't show push notifications. Try Chrome, Edge, Firefox or Safari." : !state.key ? "Push is not set up on the server yet." : null;
  return (
    <>
      {note ? <p className="tp-note">{note}</p> : <div className="tp-foot start">{state.on && <Badge cls="win" icon="check">Push is on for this device</Badge>}<button className={`tp-btn ${state.on ? "" : "primary"}`} onClick={flip}><Icon name="bell" /> {state.on ? "Turn off here" : "Turn on push on this device"}</button></div>}
      {installable && <div className="tp-foot start"><button className="tp-btn" onClick={() => install()}><Icon name="down" /> Install as an app</button></div>}
    </>
  );
}

const PARTS = { Security, Team, InviteByEmail, Support, Push };
export default PARTS;
