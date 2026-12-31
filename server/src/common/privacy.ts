export function maskPhone(phone: string): string {
  if (phone.length < 7) return "*".repeat(phone.length);
  return phone.slice(0, 3) + "*".repeat(phone.length - 7) + phone.slice(-4);
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (!email) return "";
  if (at <= 1) return "***";
  return email.slice(0, 1) + "*".repeat(at - 1) + email.slice(at);
}
