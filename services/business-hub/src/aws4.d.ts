declare module 'aws4' {
  const aws4: {
    sign(
      request: {
        host: string;
        path: string;
        method: string;
        region: string;
        service: 's3';
        headers: Record<string, string>;
        signQuery: true;
      },
      credentials: { accessKeyId: string; secretAccessKey: string },
    ): { path: string };
  };
  export default aws4;
}
