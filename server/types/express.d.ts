declare global {
  namespace Express {
    interface Request {
      user?: import('../modules/auth/types').SafeUser;
    }
  }
}
export {};
