import { createContext, useContext } from 'solid-js';
import type { JSX } from '@solidjs/web';
import type { ChatHostBridge } from './types';

const defaultHost: ChatHostBridge = {};

const ChatHostContext = createContext<ChatHostBridge>(defaultHost);

export function ChatHostProvider(props: {
  host: ChatHostBridge;
  children: JSX.Element;
}) {
  return (
    <ChatHostContext value={props.host}>
      {props.children}
    </ChatHostContext>
  );
}

export function useChatHost(): ChatHostBridge {
  return useContext(ChatHostContext);
}
