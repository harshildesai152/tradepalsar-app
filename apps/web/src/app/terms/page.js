import LegalPage, { COMPANY, CONTACT } from "@/components/shell/LegalPage";

export const metadata = { title: "Terms of service" };

const SECTIONS = [
  ["What Trade Pulsar is", [
    `Trade Pulsar is software run by ${COMPANY}. Authorised Persons (APs), who work under a registered stockbroker with the approval of a stock exchange, use it to share trades with their own clients and to talk to them.`,
    "Trade Pulsar is not a stockbroker, research analyst or investment adviser. It does not recommend trades, place orders, hold money or securities, or promise any result. A trade that you see here comes from your AP.",
  ]],
  ["Accounts", [[
    "Give correct details and keep them up to date.",
    "Keep your password, recovery codes and phone to yourself. Tell us at once if someone else may have them.",
    "One account is for one person. APs and their team must use two-factor sign-in.",
    "Never enter or send your trading password, a trading OTP or money through Trade Pulsar. Nobody from Trade Pulsar asks for them.",
  ]]],
  ["For Authorised Persons", [[
    "Use Trade Pulsar only while your approval by the exchange and your agreement with the stockbroker are valid, and only in ways your stockbroker allows.",
    "Send true documents for verification. An approval here is our own check. It does not replace an approval by SEBI, an exchange or your stockbroker.",
    "Publish only what you are permitted to publish. Research and advice need the matching SEBI registration.",
    "Do not promise or suggest assured returns, trade for clients, take client passwords, or collect money from clients.",
    "Invite only your own clients, and treat what they tell you as confidential.",
    "You are responsible for each trade and message that you or your team send.",
  ]]],
  ["For clients", [[
    "Your AP decides what to share with you. You decide yourself whether to trade, through your own account with the stockbroker.",
    "Trading in shares and in futures and options can lose money. In some F&O trades the loss can be larger than what you put in.",
    "Prices and results shown here can be late or incomplete. Check them with your stockbroker before you act.",
    "Do not pass on trades or messages that were meant for you.",
  ]]],
  ["Records", [
    "Published trades, their changes, messages, complaints and important actions are kept and cannot be edited or deleted in the app. Your AP, the stockbroker, an exchange or SEBI may need them. We share records with an authority when the law requires it.",
  ]],
  ["Complaints", [
    "Clients can raise a complaint in the app under Account. The AP and Trade Pulsar both see it. You can also complain to the stockbroker, to the exchange, or to SEBI on SCORES (scores.sebi.gov.in).",
    `For a complaint about Trade Pulsar itself, write to ${CONTACT}.`,
  ]],
  ["Pausing and ending", [
    "You can stop using Trade Pulsar at any time. An AP can end a client's access. We can pause or close an account that breaks these terms or the law, or that puts others at risk.",
  ]],
  ["Service and responsibility", [
    "We work to keep Trade Pulsar available and correct, but notifications, prices and connections can fail. Do not rely on Trade Pulsar alone for a decision that cannot wait.",
    "As far as the law allows, we are not responsible for trading losses, or for what an AP or a client writes or does.",
  ]],
  ["Changes and law", [
    "We tell you in the app before an important change to these terms takes effect. Indian law applies.",
  ]],
];

export default function TermsPage() {
  return <LegalPage title="Terms of service" version="2026-12" sections={SECTIONS} intro="These terms apply to everyone who uses Trade Pulsar. By creating an account you agree to them." />;
}
