import { createContext, useContext, type JSX } from 'solid-js';
import type { ChatHostBridge } from './types';

const defaultHost: ChatHostBridge = {};

const ChatHostContext = createContext<ChatHostBridge>(defaultHost);

export function ChatHostProvider(props: {
  host: ChatHostBridge;
  children: JSX.Element;
}) {
  return (
    <ChatHostContext.Provider value={props.host}>
      {props.children}
    </ChatHostContext.Provider>
  );
}

export function useChatHost(): ChatHostBridge {
  return useContext(ChatHostContext);
}
