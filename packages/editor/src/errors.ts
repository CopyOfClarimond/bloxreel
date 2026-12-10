export type EditErrorCode = "UNKNOWN_CLIP" | "BAD_RANGE" | "BAD_CLIP_INFO" | "BAD_CAPTION" | "EMPTY";

export class EditError extends Error {
  constructor(public readonly code: EditErrorCode, message: string) {
    super(message);
    this.name = "EditError";
  }
}
