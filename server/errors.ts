/** アプリに返すエラー。name がそのまま返事の error になる。ほかの例外は 500 になる */
export class ApiError extends Error {
  status: number

  constructor(name: string, status = 400) {
    super(name)
    this.name = name
    this.status = status
  }

  response() {
    return Response.json({ error: this.name }, { status: this.status })
  }
}
