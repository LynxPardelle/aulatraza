import { matchesPdf } from './pdf.mjs';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ApiError, requireThat } from './model.mjs';

export function s3Files(Bucket, s3 = new S3Client({})) {
  return {
    upload({ path, contentType, sha256, size }) {
      return createPresignedPost(s3, { Bucket, Key: path, Expires: 300,
        Fields: { 'Content-Type': contentType, 'x-amz-checksum-sha256': sha256, 'x-amz-checksum-algorithm': 'SHA256' },
        Conditions: [['content-length-range', size, size]] });
    },
    async archive(spec, sourceVersion, target) {
      let source;
      try { source = await s3.send(new GetObjectCommand({ Bucket, Key: spec.path, VersionId: sourceVersion })); }
      catch (error) {
        if (['NoSuchKey', 'NoSuchVersion', 'InvalidArgument'].includes(error.name)) throw new ApiError(400, 'La versión cargada no existe.');
        throw error;
      }
      if (source.ContentLength !== spec.size || source.ContentType !== spec.contentType || source.VersionId !== sourceVersion) {
        source.Body?.destroy?.();
        throw new ApiError(400, 'El archivo no coincide con la carga autorizada.');
      }
      const bytes = Buffer.from(await source.Body.transformToByteArray());
      requireThat(matchesPdf(bytes, spec), 400, 'El PDF o su huella no coinciden con la carga.');
      // Only one immutable object version can be created for this upload and
      // source version, including overlapping retries after a failed DB write.
      let result;
      try {
        result = await s3.send(new PutObjectCommand({ Bucket, Key: target, Body: bytes, ContentType: spec.contentType,
          ChecksumSHA256: spec.sha256, Metadata: { sha256: spec.sha256 }, IfNoneMatch: '*' }));
      } catch (error) {
        if (error.$metadata?.httpStatusCode !== 412) throw error;
        result = await s3.send(new HeadObjectCommand({ Bucket, Key: target }));
        requireThat(result.ContentLength === spec.size && result.Metadata?.sha256 === spec.sha256, 409, 'La copia existente cambió.');
      }
      requireThat(result.VersionId && result.VersionId !== 'null', 503, 'El almacenamiento requiere control de versiones.');
      return result.VersionId;
    },
    download(Key, VersionId) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key, VersionId, ResponseContentDisposition: 'attachment; filename="evidencia.pdf"' }), { expiresIn: 120 });
    }
  };
}
