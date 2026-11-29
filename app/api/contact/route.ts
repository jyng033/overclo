import { POST as submitContact } from "../../../api/contact.mjs";

export async function POST(request: Request) {
  return submitContact(request);
}
