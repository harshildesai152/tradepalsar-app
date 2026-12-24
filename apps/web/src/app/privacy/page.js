import LegalPage, { COMPANY, CONTACT } from "@/components/shell/LegalPage";

export const metadata = { title: "Privacy policy" };

const SECTIONS = [
  ["What we store", [[
    "Your name, email address and, if you give it, phone number.",
    "Your password as a one-way hash, which cannot be turned back into the password.",
    "For each sign-in: the time, the network address (IP) and the browser. This lets you see and sign out your devices.",
    "Trades, channels, messages, files and complaints that you send or receive.",
    "When messages and trades were delivered and opened, so that an AP knows whether a change of the stop loss arrived.",
    "What you agreed to, in which version, and when.",
    "For APs: registration numbers and the documents sent for verification. Only the last characters of a PAN are shown again.",
  ]]],
  ["What we do not store", [[
    "Trading passwords, OTPs, bank details, or orders and holdings in your trading account.",
    "Contacts, location or advertising data. Trade Pulsar has no advertising and no tracking by other companies.",
    "Where a photo was taken: the app removes this from photos before sending them.",
  ]]],
  ["Why we use it", [
    "To run your account, show you what your AP shares with you, send the notifications you asked for, keep the records that rules for the securities market require, prevent misuse, and answer your questions. We do not sell personal data.",
  ]],
  ["Who can see it", [[
    "Your AP and their team see your name, email address, your messages to them, and whether you opened trades and messages.",
    "Other clients never see your name. In a channel your posts appear as from a member.",
    "Trade Pulsar's administrators see accounts, complaints, verification documents and the record of actions. The app gives them no way into private chats.",
    "Companies that run the service for us: Neon (database), Render (server), Vercel (website) and Brevo (email). Push notifications travel through the service of your browser or phone, for example Google or Apple. Their servers can be outside India.",
    "Authorities, when the law requires it.",
  ]]],
  ["How long we keep it", [
    "Trades, messages, complaints and records of actions are kept as long as the rules for the securities market require, which can be several years after you leave. Ended sessions, used links and technical logs are deleted after weeks or months.",
  ]],
  ["Your rights", [
    "You can ask for a copy of your data, ask us to correct it, or ask us to delete what we do not have to keep by law. You can withdraw your consent. Then we close your account.",
    `Write to ${CONTACT}. If you are not satisfied with the answer, you can complain to the Data Protection Board of India under the Digital Personal Data Protection Act, 2023.`,
  ]],
  ["Security", [
    "Connections are encrypted. Each AP's records are separated from every other AP's by rules in the database itself. Two-factor sign-in is compulsory for APs, their teams and administrators. If personal data is ever exposed, we tell the people affected and the authorities as the law requires.",
  ]],
  ["Age", ["Trade Pulsar is for people aged 18 or older."]],
];

export default function PrivacyPage() {
  return <LegalPage title="Privacy policy" version="2026-12" sections={SECTIONS} intro={`This policy explains what ${COMPANY} stores about you in Trade Pulsar, why, and what you can ask of us.`} />;
}
