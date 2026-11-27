// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			profilePreview?: boolean;
			postEditorSaved?: string;
		}
		// interface Platform {}
	}
}

export {};
