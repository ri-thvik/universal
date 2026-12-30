export interface Config {
  sharedSecret: string;
  port: number;
  nodeEnv: string;
  downloadTempDir: string;
  maxConcurrentDownloads: number;
  maxDownloadSizeMb: number;
  s3Endpoint: string;
  s3Bucket: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
  s3Region: string;
  downloadTtlMinutes: number;
}