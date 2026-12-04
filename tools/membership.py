"""AulaTraza operator commands. Uses the AWS CLI's selected identity and region."""
import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path


def aws(service, operation, **request):
    # The AWS CLI accepts JSON files on Windows and Linux without quoting differences.
    with tempfile.TemporaryDirectory(prefix="aulatraza-") as directory:
        path = Path(directory, "request.json")
        path.write_text(json.dumps(request), encoding="utf-8")
        result = subprocess.run(
            ["aws", service, operation, "--cli-input-json", "file://" + str(path),
             "--no-cli-pager", "--output", "json"],
            check=True, capture_output=True, encoding="utf-8",
        )
    return json.loads(result.stdout) if result.stdout.strip() else {}


def outputs(stage):
    stack = "aulatraza-" + stage
    response = aws("cloudformation", "describe-stacks", StackName=stack)
    return {entry["OutputKey"]: entry["OutputValue"] for entry in response["Stacks"][0]["Outputs"]}


def grant(args):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", args.org):
        raise ValueError("Identificador de organización inválido")
    resources = outputs(args.stage)
    user = aws("cognito-idp", "admin-get-user", UserPoolId=resources["UserPoolId"], Username=args.username)
    if not user["Enabled"]:
        raise ValueError("Cuenta de Cognito deshabilitada")
    sub = next(entry["Value"] for entry in user["UserAttributes"] if entry["Name"] == "sub")
    member = {"pk": {"S": "ORG#" + args.org}, "sk": {"S": "MEMBER#" + sub}}
    # Keep other attributes on retries and preserve revoked memberships.
    aws("dynamodb", "update-item", TableName=resources["DataTable"], Key=member,
        UpdateExpression="SET #role = :role, #active = :yes",
        ConditionExpression="attribute_not_exists(pk) OR (#role = :role AND #active = :yes)",
        ExpressionAttributeNames={"#role": "role", "#active": "active"},
        ExpressionAttributeValues={":role": {"S": args.role}, ":yes": {"BOOL": True}})
    print("Membresía activa en", args.stage, "con rol", args.role)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Vincula una cuenta existente del pool del ambiente a una organización.")
    parser.add_argument("stage", choices=["development", "testing", "production"])
    parser.add_argument("org")
    parser.add_argument("username")
    parser.add_argument("role", choices=["coordinator", "instructor", "reviewer"])
    try:
        grant(parser.parse_args())
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr.strip() or "Falló AWS CLI") from None
