declare global {
	namespace App {
		interface PageState {
			profilePreview?: boolean;
			postEditorSaved?: string;
		}
	}
}

export {};
