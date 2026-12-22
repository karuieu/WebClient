interface RunningSiteProps {
  title: string;
  document: string;
}

// Never add allow-same-origin here: the page would get the app's origin, key, chats and DOM; without it the
// frame is an opaque origin. Forms stay allowed so submit events fire, and the page's CSP still stops them
// being sent.
const RUN_SANDBOX = "allow-scripts allow-forms";

export function RunningSite({ title, document }: RunningSiteProps): React.JSX.Element {
  return (
    <iframe
      title={title}
      srcDoc={document}
      sandbox={RUN_SANDBOX}
      referrerPolicy="no-referrer"
      className="size-full border-0 bg-white"
    />
  );
}
