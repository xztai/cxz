import { createContext } from 'svelte';

export const [getNotice, setNotice] = createContext<(message: string) => void>();
