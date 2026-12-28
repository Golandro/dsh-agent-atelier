/** Internal contract violation in the document read path; maps to 500 `internal`. */
export class DocumentContractError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DocumentContractError'
  }
}
