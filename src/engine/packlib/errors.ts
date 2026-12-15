/** A packed library could not be built or loaded. The message is meant for the user as it is. */
export class PackLibError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackLibError';
  }
}
