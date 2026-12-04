"""Run a browser beta on a deployed AulaTraza environment with disposable fixtures."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import uuid

import boto3
from botocore.exceptions import ClientError

HERE = Path(__file__).resolve().parent
HOSTS = {"testing": "aulatraza-test.lynxpardelle.com", "production": "aulatraza.lynxpardelle.com"}


def stack_outputs(session, stage):
    stack = session.client("cloudformation").describe_stacks(StackName="aulatraza-" + stage)["Stacks"][0]
    if stack["StackStatus"] not in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
        raise RuntimeError("El stack no terminó su despliegue")
    values = {item["OutputKey"]: item["OutputValue"] for item in stack["Outputs"]}
    if values["FrontendUrl"] != "https://" + HOSTS[stage]:
        raise RuntimeError("El dominio del stack no coincide con el ambiente")
    return values


def create_actor(cognito, pool, table, org, username, created):
    password = "Aa9!" + secrets.token_urlsafe(35)
    actor = cognito.admin_create_user(
        UserPoolId=pool, Username=username, MessageAction="SUPPRESS",
        UserAttributes=[{"Name": "email", "Value": username}, {"Name": "email_verified", "Value": "true"}]
    )["User"]
    # Only register cleanup after creation succeeded (never delete a pre-existing account).
    created.append(actor["Username"])
    cognito.admin_set_user_password(UserPoolId=pool, Username=actor["Username"], Password=password, Permanent=True)
    sub = next(item["Value"] for item in actor["Attributes"] if item["Name"] == "sub")
    table.put_item(Item={"pk": "ORG#" + org, "sk": "MEMBER#" + sub, "active": True, "role": "coordinator"},
                   ConditionExpression="attribute_not_exists(pk)")
    return {"username": username, "password": password, "org": org}


def keys(table, partition):
    args = dict(KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": partition},
                ProjectionExpression="pk, sk", ConsistentRead=True)
    rows = []
    while True:
        result = table.query(**args)
        rows.extend(result["Items"])
        if "LastEvaluatedKey" not in result:
            return rows
        args["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def clear_data(table, s3, bucket, org, full):
    if not re.fullmatch(r"qa-[0-9a-f]{32}(-other)?", org):
        raise ValueError("Espacio de prueba inválido")
    pk = "ORG#" + org
    rows = keys(table, pk)
    if full:
        group_pk = pk + "#GROUP#equipo"
        group_rows = keys(table, group_pk)
        rows.extend(keys(table, pk + "#COURSE#curso"))
        for row in group_rows:
            if row["sk"].startswith("EVIDENCE#"):
                rows.extend(keys(table, group_pk + "#" + row["sk"]))
        rows.extend(group_rows)
        for path in ("staging/", "evidence/"):
            versions = []
            for page in s3.get_paginator("list_object_versions").paginate(Bucket=bucket, Prefix=path + org + "/"):
                for obj in page.get("Versions", []) + page.get("DeleteMarkers", []):
                    versions.append({"Key": obj["Key"], "VersionId": obj["VersionId"]})
            for obj in versions:
                s3.delete_object(Bucket=bucket, **obj)
    for row in rows:
        table.delete_item(Key=row)


def run(stage, region):
    # Check the browser installation before creating identities.
    subprocess.run(["node", str(HERE / "cloud-browser.mjs"), "--check"], check=True)
    session = boto3.Session(region_name=region)
    values = stack_outputs(session, stage)
    pool, bucket = values["UserPoolId"], values["EvidenceBucketName"]
    cognito = session.client("cognito-idp")
    table = session.resource("dynamodb").Table(values["DataTable"])
    s3 = session.client("s3")
    prefix = cognito.describe_user_pool(UserPoolId=pool)["UserPool"]["Domain"]
    domain = "https://" + prefix + ".auth." + region + ".amazoncognito.com"
    run_id = uuid.uuid4().hex
    org = "qa-" + run_id
    print("Beta en", stage, "· ejecución", run_id, flush=True)
    created, organizations, errors = [], [], []
    try:
        actors = []
        for index in range(2 if stage == "testing" else 1):
            tenant = org if index == 0 else org + "-other"
            organizations.append(tenant)
            actors.append(create_actor(cognito, pool, table, tenant,
                                       tenant + "@example.invalid", created))
        args = {"stage": stage, "origin": values["FrontendUrl"], "cognito": domain, "actors": actors}
        subprocess.run(["node", str(HERE / "cloud-browser.mjs")], input=json.dumps(args), text=True,
                       check=True, timeout=600, env={**os.environ, "DEBUG": "", "PWDEBUG": ""})
    finally:
        for tenant in organizations:
            try:
                clear_data(table, s3, bucket, tenant, stage == "testing" and tenant == org)
            except Exception as error:
                errors.append("datos/" + type(error).__name__)
        for name in created:
            try:
                cognito.admin_delete_user(UserPoolId=pool, Username=name)
            except Exception as error:
                errors.append("usuario/" + type(error).__name__)
        if errors:
            raise RuntimeError("Revisar limpieza de ejecución " + run_id + " (" + ", ".join(errors) + ")")
        print("Fixtures e identidades retirados.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=HOSTS)
    parser.add_argument("--region", default="us-east-1")
    args = parser.parse_args()
    try:
        run(args.stage, args.region)
    except ClientError as e:
        raise SystemExit(e.operation_name + " · " + e.response["Error"]["Code"]) from None
    except subprocess.SubprocessError:
        raise SystemExit("La comprobación de navegador no terminó correctamente.") from None
